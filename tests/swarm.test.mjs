import assert from "node:assert/strict";
import test from "node:test";
import { parseSosLocally } from "../backend/agents/triageAgent.mjs";
import { createCirclePolygon, pointInPolygon } from "../backend/digitalTwin/geometry.mjs";
import { findSafePath } from "../backend/digitalTwin/mapGraph.mjs";
import { createSwarmRuntime } from "../backend/swarmRuntime.mjs";

const waitTick = (ms = 40) => new Promise((r) => setTimeout(r, ms));

test("Geometry & Dijkstra detour around active flood polygon", () => {
  const runtime = createSwarmRuntime();
  const { lat, lng } = runtime.state.center;
  const poly = createCirclePolygon(lat, lng, 0.8);
  assert.equal(pointInPolygon({ lat, lng }, poly), true);

  const directBefore = findSafePath(
    runtime.state.nodes,
    runtime.state.edges,
    "n-mid",
    "s-mid",
    [],
    ["road"]
  );
  assert.equal(directBefore.reachable, true);
  assert.deepEqual(directBefore.pathNodeIds, ["n-mid", "s-mid"]);

  const detourAfter = findSafePath(
    runtime.state.nodes,
    runtime.state.edges,
    "n-mid",
    "s-mid",
    [{ id: "h1", type: "flood", label: "Central Flood", severity: 0.9, active: true, verified: true, polygon: poly }],
    ["road"]
  );
  assert.equal(detourAfter.reachable, true);
  assert.notDeepEqual(detourAfter.pathNodeIds, ["n-mid", "s-mid"]);
  assert.ok(detourAfter.pathNodeIds.length > 2);
});

test("Triage Agent parses both natural language and coded offline SMS", () => {
  const runtime = createSwarmRuntime();

  const nlp = parseSosLocally(
    "St. Mary Clinic flooded! Need 25 insulin vials and 120L water ASAP!",
    runtime.state.shelters
  );
  assert.equal(nlp.targetShelterId, "shelter-clinic");
  assert.equal(nlp.items.insulin, 25);
  assert.equal(nlp.items.water, 120);
  assert.equal(nlp.coldChain, true);
  assert.equal(nlp.urgency, "critical");

  const sms = parseSosLocally(
    "SOS#SHELTER:shelter-delta#WATER:200#GENERATORS:2",
    runtime.state.shelters
  );
  assert.equal(sms.targetShelterId, "shelter-delta");
  assert.equal(sms.items.water, 200);
  assert.equal(sms.items.generators, 2);
  assert.equal(sms.channel, "offline-sms-gateway");
});

test("Inventory Agent splits orders across multiple hubs when nearest lacks full stock", async () => {
  const runtime = createSwarmRuntime();

  // South Co-op has 180 water; requesting 260 forces split with MedCold Pharma Vault / North Depot
  runtime.bus.publish("RAW_SOS_RECEIVED", {
    rawText: "St. Mary Clinic needs 260L water",
  });
  await waitTick();

  assert.equal(runtime.state.managerRequests.length, 2);
  for (const req of [...runtime.state.managerRequests]) {
    runtime.bus.publish("MANAGER_RESPONSE", { requestId: req.id, decision: "yes" });
  }
  await waitTick();

  assert.equal(runtime.state.missions.length, 2);
  const totalWaterDispatched = runtime.state.missions.reduce(
    (sum, m) => sum + (m.items.water || 0),
    0
  );
  assert.equal(totalWaterDispatched, 260);
});

test("Manager NO response escalates order to next nearest shop/hub", async () => {
  const runtime = createSwarmRuntime();

  runtime.bus.publish("RAW_SOS_RECEIVED", {
    rawText: "St. Mary Clinic needs 50L water",
  });
  await waitTick();

  const firstReq = runtime.state.managerRequests[0];
  assert.equal(firstReq.status, "pending_manager");

  // First manager says NO -> escalates to next nearest hub
  runtime.bus.publish("MANAGER_RESPONSE", { requestId: firstReq.id, decision: "no" });
  await waitTick();

  assert.equal(firstReq.status, "rejected");
  const secondReq = runtime.state.managerRequests[0];
  assert.equal(secondReq.status, "pending_manager");
  assert.notEqual(secondReq.hubId, firstReq.hubId);

  // Second manager says YES -> dispatches mission
  runtime.bus.publish("MANAGER_RESPONSE", { requestId: secondReq.id, decision: "yes" });
  await waitTick();
  assert.equal(runtime.state.missions.length, 1);
});

test("End-to-end swarm dispatch, self-healing reroute, and multimodal boat/drone relay", async () => {
  const runtime = createSwarmRuntime();

  // Send a critical cold-chain SOS for St. Mary Clinic (only hub-pharma stocks insulin)
  runtime.bus.publish("RAW_SOS_RECEIVED", {
    rawText: "St. Mary Clinic needs 20 insulin vials urgently!",
  });
  await waitTick();

  runtime.bus.publish("MANAGER_RESPONSE", {
    requestId: runtime.state.managerRequests[0].id,
    decision: "yes",
  });
  await waitTick();

  assert.equal(runtime.state.missions.length, 1);
  const msn = runtime.state.missions[0];
  assert.equal(msn.status, "en_route");
  assert.equal(msn.coldChain, true);
  assert.equal(msn.plan.multimodal, false);

  // Sever ALL 3 bridges -> RoutingAgent must self-heal into Truck -> Boat/Drone multimodal relay!
  runtime.bus.publish("HAZARD_REPORTED", {
    type: "bridge_out",
    label: "All 3 River Bridges Compromised",
    severity: 1.0,
    official: true,
    targetEdgeIds: ["e-br-west", "e-br-central", "e-br-east"],
  });
  await waitTick();

  assert.equal(msn.plan.multimodal, true);
  assert.ok(["boat", "drone"].includes(msn.plan.relayMode));
  assert.equal(msn.plan.legs.length, 2);
});

test("Crowdsourced trust scoring holds low-trust report until corroborated", async () => {
  const runtime = createSwarmRuntime();

  runtime.bus.publish("HAZARD_REPORTED", {
    type: "flood",
    label: "Unverified Street Flooding",
    lat: 12.9715,
    lng: 77.595,
    radiusKm: 0.6,
    severity: 0.85,
    trustScore: 0.4,
  });
  await waitTick();

  assert.equal(runtime.state.hazards.length, 1);
  assert.equal(runtime.state.hazards[0].verified, false);

  runtime.bus.publish("HAZARD_REPORTED", {
    type: "flood",
    label: "Corroborated Street Flooding",
    lat: 12.9715,
    lng: 77.595,
    radiusKm: 0.6,
    severity: 0.85,
    trustScore: 0.45,
  });
  await waitTick();

  assert.equal(runtime.state.hazards[0].verified, true);
});

test("Autonomy threshold guardrail pauses risky missions for 1-click human approval", async () => {
  const runtime = createSwarmRuntime();
  runtime.state.autonomyThreshold = 0.2;

  // Regional flood warning (severity 0.45 < 0.65 blocking, so passable with risk 0.45 > 0.2)
  runtime.bus.publish("HAZARD_REPORTED", {
    type: "flood",
    label: "Basin-Wide Moderate Flood Warning",
    lat: runtime.state.center.lat,
    lng: runtime.state.center.lng,
    radiusKm: 4.0,
    severity: 0.45,
    official: true,
  });

  runtime.bus.publish("RAW_SOS_RECEIVED", {
    rawText: "St. Mary Clinic needs 15 insulin vials",
  });
  await waitTick();

  runtime.bus.publish("MANAGER_RESPONSE", {
    requestId: runtime.state.managerRequests[0].id,
    decision: "yes",
  });
  await waitTick();

  const mission = runtime.state.missions[0];
  assert.equal(mission.status, "awaiting_approval");

  runtime.bus.publish("APPROVE_MISSION", { missionId: mission.id });
  await waitTick();

  assert.equal(mission.status, "en_route");
});
