import { findSafePath } from "../digitalTwin/mapGraph.mjs";
import { findMultimodalRelay } from "../digitalTwin/multimodal.mjs";
import { ITEM_CATALOG } from "../models.mjs";

function computePayloadMetrics(items) {
  let totalWeightKg = 0;
  let requiresColdChain = false;
  let requiresHeavyLift = false;

  for (const [k, qty] of Object.entries(items)) {
    const meta = ITEM_CATALOG[k] || { weightKg: 1, coldChain: false };
    totalWeightKg += meta.weightKg * qty;
    if (meta.coldChain) requiresColdChain = true;
    if (meta.heavyLift) requiresHeavyLift = true;
  }

  return {
    totalWeightKg: Number(totalWeightKg.toFixed(1)),
    requiresColdChain,
    requiresHeavyLift,
  };
}

export function planRouteForMission({
  state,
  hubNodeId,
  targetNodeId,
  items,
}) {
  const { totalWeightKg, requiresColdChain, requiresHeavyLift } =
    computePayloadMetrics(items);

  // 1. Try direct road path first
  const roadPlan = findSafePath(
    state.nodes,
    state.edges,
    hubNodeId,
    targetNodeId,
    state.hazards,
    ["road"]
  );

  // Choose idle truck (preferring coldChain match & closest to hub)
  const idleTrucks = state.vehicles.filter(
    (v) => v.type === "truck" && v.status === "idle" && v.capacityKg >= totalWeightKg
  );
  const coldTrucks = idleTrucks.filter((v) => v.coldChain);
  const selectedTruck =
    (requiresColdChain && coldTrucks[0]) ||
    idleTrucks.find((v) => v.nodeId === hubNodeId) ||
    idleTrucks[0] ||
    state.vehicles.find((v) => v.type === "truck"); // virtual dispatch fallback if all busy

  if (roadPlan.reachable) {
    return {
      reachable: true,
      multimodal: false,
      vehicleIds: [selectedTruck.id],
      primaryVehicleId: selectedTruck.id,
      legs: [{ vehicleType: "truck", vehicleId: selectedTruck.id, ...roadPlan }],
      distanceKm: roadPlan.distanceKm,
      estimatedMinutes: roadPlan.estimatedMinutes,
      maxRiskScore: roadPlan.maxRiskScore,
      totalWeightKg,
      requiresColdChain,
    };
  }

  // 2. Direct road severed -> trigger Multi-Modal Relay (Truck -> Boat or Truck -> Drone)
  const availableBoats = state.vehicles.filter(
    (v) => v.type === "boat" && v.status === "idle"
  );
  const availableDrones = state.vehicles.filter(
    (v) =>
      v.type === "drone" &&
      v.status === "idle" &&
      totalWeightKg <= v.capacityKg
  );

  const relayPlan = findMultimodalRelay({
    nodes: state.nodes,
    edges: state.edges,
    hubNodeId,
    targetNodeId,
    hazards: state.hazards,
    availableBoats: availableBoats.length ? availableBoats : state.vehicles.filter((v) => v.type === "boat"),
    availableDrones: availableDrones.length ? availableDrones : state.vehicles.filter((v) => v.type === "drone" && totalWeightKg <= v.capacityKg),
    requiresHeavyLift,
  });

  if (!relayPlan.reachable) {
    return { reachable: false, reason: relayPlan.reason };
  }

  const relayVehicle =
    relayPlan.relayMode === "boat"
      ? availableBoats[0] || state.vehicles.find((v) => v.type === "boat")
      : availableDrones[0] || state.vehicles.find((v) => v.type === "drone");

  relayPlan.legs[0].vehicleId = selectedTruck.id;
  relayPlan.legs[1].vehicleId = relayVehicle.id;

  return {
    ...relayPlan,
    vehicleIds: [selectedTruck.id, relayVehicle.id],
    primaryVehicleId: selectedTruck.id,
    totalWeightKg,
    requiresColdChain,
  };
}

export function registerRoutingAgent(state, bus) {
  bus.on("SUPPLY_RESERVED", ({ sos, reservation }) => {
    const plan = planRouteForMission({
      state,
      hubNodeId: reservation.hubNodeId,
      targetNodeId: sos.targetNodeId,
      items: reservation.items,
    });

    if (!plan.reachable) {
      bus.logAgent({
        agent: "RoutingAgent",
        level: "error",
        eventType: "ROUTE_BLOCKED",
        message: `All road, river, and drone corridors from ${reservation.hubName} to ${sos.targetShelterName} are severed!`,
      });
      return;
    }

    const modeDesc = plan.multimodal
      ? `MULTI-MODAL RELAY (Truck ${plan.legs[0].vehicleId} -> ${plan.relayMode.toUpperCase()} ${plan.legs[1].vehicleId} via ${plan.handoffNodeName})`
      : `Direct Road (${plan.primaryVehicleId})`;

    bus.logAgent({
      agent: "RoutingAgent",
      level: plan.multimodal ? "warn" : "info",
      eventType: "ROUTE_PLANNED",
      message: `Computed safe path for ${sos.id}: ${modeDesc}, ${plan.distanceKm} km, ETA ${plan.estimatedMinutes}m, Risk ${Math.round(
        plan.maxRiskScore * 100
      )}%.`,
    });

    bus.publish("ROUTE_PLANNED", { sos, reservation, plan });
  });

  // Self-healing mid-trip rerouting whenever a new verified hazard updates the Digital Twin
  bus.on("HAZARD_UPDATED", () => {
    const activeMissions = state.missions.filter(
      (m) => m.status === "en_route" || m.status === "awaiting_approval"
    );

    for (const mission of activeMissions) {
      const currentLeg = mission.plan.legs[mission.activeLegIndex];
      if (!currentLeg) continue;

      const startNodeId =
        mission.activeLegIndex === 0
          ? mission.hubNodeId
          : mission.plan.handoffNodeId;

      const updatedPlan = planRouteForMission({
        state,
        hubNodeId: startNodeId,
        targetNodeId: mission.targetNodeId,
        items: mission.items,
      });

      if (!updatedPlan.reachable) {
        mission.status = "blocked";
        bus.logAgent({
          agent: "RoutingAgent",
          level: "error",
          eventType: "MISSION_BLOCKED",
          message: `Mission ${mission.id} (${mission.targetShelterName}) lost all viable corridors after hazard update!`,
        });
        continue;
      }

      const oldPath = JSON.stringify(mission.plan.legs.map((l) => l.pathNodeIds));
      const newPath = JSON.stringify(updatedPlan.legs.map((l) => l.pathNodeIds));

      if (oldPath !== newPath) {
        // Release old vehicle routes and assign updated path
        for (const vId of mission.plan.vehicleIds) {
          const v = state.vehicles.find((veh) => veh.id === vId);
          if (v && v.missionId === mission.id && v.id !== updatedPlan.primaryVehicleId) {
            v.status = "idle";
            v.missionId = null;
            v.routeCoords = [];
          }
        }

        mission.plan = updatedPlan;
        mission.activeLegIndex = 0;
        const primaryVeh = state.vehicles.find(
          (v) => v.id === updatedPlan.primaryVehicleId
        );
        if (primaryVeh && mission.status === "en_route") {
          primaryVeh.status = "en_route";
          primaryVeh.missionId = mission.id;
          primaryVeh.routeCoords = updatedPlan.legs[0].pathCoords;
          primaryVeh.routeIndex = 0;
        }

        const modeNote = updatedPlan.multimodal
          ? `Switched to ${updatedPlan.relayMode.toUpperCase()} RELAY via ${updatedPlan.handoffNodeName}`
          : `Rerouted via ${updatedPlan.legs[0].pathNodeIds.join(" -> ")}`;

        bus.logAgent({
          agent: "RoutingAgent",
          level: "warn",
          eventType: "MISSION_REROUTED",
          message: `Self-healing reroute for ${mission.id}: ${modeNote} (New ETA ${updatedPlan.estimatedMinutes}m, Risk ${Math.round(
            updatedPlan.maxRiskScore * 100
          )}%).`,
          metadata: { missionId: mission.id, multimodal: updatedPlan.multimodal },
        });
      }
    }
  });
}
