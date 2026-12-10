import { findSafePath } from "../digitalTwin/mapGraph.mjs";

export function dispatchMissionLeg(state, mission, legIndex = 0) {
  const leg = mission.plan.legs[legIndex];
  if (!leg) return;

  const vehicle = state.vehicles.find((v) => v.id === leg.vehicleId);
  if (!vehicle) return;

  mission.activeLegIndex = legIndex;
  mission.status = "en_route";

  vehicle.status = "en_route";
  vehicle.missionId = mission.id;
  vehicle.routeCoords = leg.pathCoords;
  vehicle.routeIndex = 0;

  if (leg.pathCoords[0]) {
    vehicle.lat = leg.pathCoords[0].lat;
    vehicle.lng = leg.pathCoords[0].lng;
    vehicle.nodeId = leg.pathCoords[0].nodeId;
  }
}

export function registerCoordinatorAgent(state, bus) {
  bus.on("ROUTE_PLANNED", ({ sos, reservation, plan }) => {
    const requiresApproval = plan.maxRiskScore > state.autonomyThreshold;

    const mission = {
      id: `MSN-${Date.now().toString().slice(-5)}`,
      sosId: sos.id,
      hubId: reservation.hubId,
      hubName: reservation.hubName,
      hubNodeId: reservation.hubNodeId,
      targetShelterId: sos.targetShelterId,
      targetShelterName: sos.targetShelterName,
      targetNodeId: sos.targetNodeId,
      items: reservation.items,
      urgency: sos.urgency,
      coldChain: plan.requiresColdChain,
      tteRemainingMin: sos.expiryMinutes,
      plan,
      activeLegIndex: 0,
      status: requiresApproval ? "awaiting_approval" : "en_route",
      createdAt: new Date().toISOString(),
    };

    state.missions.unshift(mission);

    if (requiresApproval) {
      bus.logAgent({
        agent: "CoordinatorAgent",
        level: "warn",
        eventType: "APPROVAL_REQUIRED",
        message: `Guardrail triggered for ${mission.id}: Route risk ${Math.round(
          plan.maxRiskScore * 100
        )}% exceeds autonomy threshold (${Math.round(
          state.autonomyThreshold * 100
        )}%). Awaiting human commander 1-click approval.`,
        metadata: { missionId: mission.id },
      });
    } else {
      dispatchMissionLeg(state, mission, 0);
      bus.logAgent({
        agent: "CoordinatorAgent",
        level: "success",
        eventType: "MISSION_DISPATCHED",
        message: `Autonomously dispatched ${mission.id} (${plan.primaryVehicleId}) from ${reservation.hubName} to ${sos.targetShelterName}.`,
        metadata: { missionId: mission.id },
      });
    }
  });

  bus.on("APPROVE_MISSION", ({ missionId }) => {
    const mission = state.missions.find((m) => m.id === missionId);
    if (!mission || mission.status !== "awaiting_approval") return;

    dispatchMissionLeg(state, mission, 0);
    bus.logAgent({
      agent: "CoordinatorAgent",
      level: "success",
      eventType: "HUMAN_APPROVED",
      message: `Commander approved ${mission.id}. Vehicle ${mission.plan.primaryVehicleId} rolling out immediately.`,
    });
  });

  bus.on("PREPOSITION_RECOMMENDED", () => {
    const lowHub = state.hubs.find((h) => !h.elevated && h.inventory.water >= 60);
    const highHub = state.hubs.find((h) => h.elevated);
    if (!lowHub || !highHub) return;

    const path = findSafePath(
      state.nodes,
      state.edges,
      lowHub.nodeId,
      highHub.nodeId,
      state.hazards,
      ["road"]
    );
    if (!path.reachable) return;

    lowHub.inventory.water -= 60;
    highHub.inventory.water += 60;

    bus.logAgent({
      agent: "CoordinatorAgent",
      level: "info",
      eventType: "PREPOSITION_EXECUTED",
      message: `Anticipatory Swarm moved 60L emergency water reserves from flood-prone ${lowHub.name} to elevated ${highHub.name} before storm surge.`,
    });
  });
}

/**
 * Advances active vehicles along their routes every simulation tick.
 */
export function tickSimulation(state, bus) {
  for (const mission of state.missions) {
    if (mission.status === "en_route" && mission.coldChain && mission.tteRemainingMin > 0) {
      mission.tteRemainingMin = Math.max(0, Number((mission.tteRemainingMin - 0.15).toFixed(1)));
    }
  }

  for (const vehicle of state.vehicles) {
    if (vehicle.status !== "en_route" || !vehicle.routeCoords?.length) continue;

    const nextIdx = vehicle.routeIndex + 1;
    if (nextIdx >= vehicle.routeCoords.length) {
      // Reached end of current leg
      const mission = state.missions.find((m) => m.id === vehicle.missionId);
      vehicle.status = "idle";
      vehicle.missionId = null;
      vehicle.routeCoords = [];
      vehicle.routeIndex = 0;

      if (mission) {
        const nextLegIdx = mission.activeLegIndex + 1;
        if (nextLegIdx < mission.plan.legs.length) {
          // Handoff to next modal leg (e.g., Truck -> Boat / Drone)
          dispatchMissionLeg(state, mission, nextLegIdx);
          const nextLeg = mission.plan.legs[nextLegIdx];
          bus.logAgent({
            agent: "CoordinatorAgent",
            level: "info",
            eventType: "MULTIMODAL_HANDOFF",
            message: `Handoff complete at ${mission.plan.handoffNodeName}: cargo transferred to ${nextLeg.vehicleType.toUpperCase()} ${nextLeg.vehicleId} for final leg to ${mission.targetShelterName}.`,
          });
        } else {
          mission.status = "delivered";
          mission.deliveredAt = new Date().toISOString();
          const sos = state.sosQueue.find((s) => s.id === mission.sosId);
          if (sos) sos.status = "delivered";
          bus.logAgent({
            agent: "CoordinatorAgent",
            level: "success",
            eventType: "MISSION_DELIVERED",
            message: `DELIVERED ${mission.id}: ${Object.entries(mission.items)
              .map(([k, v]) => `${v} ${k}`)
              .join(", ")} safely arrived at ${mission.targetShelterName}.`,
          });
        }
      }
      continue;
    }

    // Move smoothly (25% progress per 1-second tick between waypoints, or snap to waypoint)
    const target = vehicle.routeCoords[nextIdx];
    const dLat = target.lat - vehicle.lat;
    const dLng = target.lng - vehicle.lng;
    const stepFactor = vehicle.type === "drone" ? 0.55 : 0.35;

    if (Math.hypot(dLat, dLng) < 0.0025) {
      vehicle.lat = target.lat;
      vehicle.lng = target.lng;
      vehicle.nodeId = target.nodeId;
      vehicle.routeIndex = nextIdx;
    } else {
      vehicle.lat = Number((vehicle.lat + dLat * stepFactor).toFixed(5));
      vehicle.lng = Number((vehicle.lng + dLng * stepFactor).toFixed(5));
    }

    vehicle.fuelPct = Math.max(5, Number((vehicle.fuelPct - 0.1).toFixed(1)));
  }
}
