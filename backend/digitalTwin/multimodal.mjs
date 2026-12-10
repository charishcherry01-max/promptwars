import { haversineKm, segmentIntersectsPolygon } from "./geometry.mjs";
import { findSafePath } from "./mapGraph.mjs";

const DRONE_MAX_RANGE_KM = 8.0;
const DRONE_SPEED_KMH = 68;

/**
 * Computes a direct aerial corridor for a cargo drone, checking only severe storm cores.
 */
export function evaluateDroneLeg(fromNode, toNode, hazards = []) {
  const distanceKm = haversineKm(fromNode, toNode);
  if (distanceKm > DRONE_MAX_RANGE_KM) {
    return { reachable: false, reason: "Exceeds drone battery range" };
  }

  let maxRiskScore = 0.15;
  for (const h of hazards) {
    if (!h.active || !h.verified) continue;
    if (h.type === "storm" && h.polygon?.length >= 3) {
      if (segmentIntersectsPolygon(fromNode, toNode, h.polygon)) {
        if (h.severity >= 0.85) {
          return {
            reachable: false,
            reason: `Blocked by severe storm cell: ${h.label}`,
          };
        }
        maxRiskScore = Math.max(maxRiskScore, h.severity * 0.7);
      }
    }
  }

  return {
    reachable: true,
    mode: "drone",
    pathNodeIds: [fromNode.id, toNode.id],
    pathCoords: [
      { lat: fromNode.lat, lng: fromNode.lng, nodeId: fromNode.id },
      { lat: toNode.lat, lng: toNode.lng, nodeId: toNode.id },
    ],
    distanceKm: Number(distanceKm.toFixed(2)),
    estimatedMinutes: Math.max(2, Math.round((distanceKm / DRONE_SPEED_KMH) * 60)),
    maxRiskScore: Number(maxRiskScore.toFixed(2)),
  };
}

/**
 * Attempts to construct a 2-leg Multi-Modal Relay (Truck -> Boat or Truck -> Drone)
 * when direct road access to a shelter is severed by floods or collapsed bridges.
 */
export function findMultimodalRelay({
  nodes,
  edges,
  hubNodeId,
  targetNodeId,
  hazards,
  availableBoats = [],
  availableDrones = [],
  requiresHeavyLift = false,
}) {
  const nodesById = new Map(nodes.map((n) => [n.id, n]));
  const targetNode = nodesById.get(targetNodeId);
  if (!targetNode) return { reachable: false };

  let bestPlan = null;

  for (const candidateHandoff of nodes) {
    if (candidateHandoff.id === targetNodeId) continue;

    // Leg 1: Road truck from hub to candidate handoff staging node
    const truckLeg = findSafePath(
      nodes,
      edges,
      hubNodeId,
      candidateHandoff.id,
      hazards,
      ["road"]
    );
    if (!truckLeg.reachable) continue;

    // Option A: Boat relay via river/floodwater edges
    if (availableBoats.length > 0 && candidateHandoff.hasDock) {
      const boatLeg = findSafePath(
        nodes,
        edges,
        candidateHandoff.id,
        targetNodeId,
        hazards,
        ["water"]
      );
      if (boatLeg.reachable) {
        const totalMinutes = truckLeg.estimatedMinutes + boatLeg.estimatedMinutes + 4; // +4m transfer
        const totalKm = Number((truckLeg.distanceKm + boatLeg.distanceKm).toFixed(2));
        const maxRisk = Math.max(truckLeg.maxRiskScore, boatLeg.maxRiskScore);
        if (!bestPlan || totalMinutes < bestPlan.estimatedMinutes) {
          bestPlan = {
            reachable: true,
            multimodal: true,
            relayMode: "boat",
            handoffNodeId: candidateHandoff.id,
            handoffNodeName: candidateHandoff.name,
            legs: [
              { vehicleType: "truck", ...truckLeg },
              { vehicleType: "boat", ...boatLeg },
            ],
            distanceKm: totalKm,
            estimatedMinutes: totalMinutes,
            maxRiskScore: maxRisk,
          };
        }
      }
    }

    // Option B: Heavy-lift cargo drone relay over flooded roads (for light/urgent payloads)
    if (availableDrones.length > 0 && !requiresHeavyLift) {
      const droneLeg = evaluateDroneLeg(candidateHandoff, targetNode, hazards);
      if (droneLeg.reachable) {
        const totalMinutes = truckLeg.estimatedMinutes + droneLeg.estimatedMinutes + 2;
        const totalKm = Number((truckLeg.distanceKm + droneLeg.distanceKm).toFixed(2));
        const maxRisk = Math.max(truckLeg.maxRiskScore, droneLeg.maxRiskScore);
        if (!bestPlan || totalMinutes < bestPlan.estimatedMinutes) {
          bestPlan = {
            reachable: true,
            multimodal: true,
            relayMode: "drone",
            handoffNodeId: candidateHandoff.id,
            handoffNodeName: candidateHandoff.name,
            legs: [
              { vehicleType: "truck", ...truckLeg },
              { vehicleType: "drone", ...droneLeg },
            ],
            distanceKm: totalKm,
            estimatedMinutes: totalMinutes,
            maxRiskScore: maxRisk,
          };
        }
      }
    }
  }

  return bestPlan || { reachable: false, reason: "No viable multimodal relay found" };
}
