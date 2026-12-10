import {
  haversineKm,
  pointToPolygonDistanceKm,
  segmentIntersectsPolygon,
} from "./geometry.mjs";

const MODE_SPEED_KMH = {
  road: 42,
  water: 24,
  air: 65,
};

/**
 * Evaluates all edges in the digital twin against active verified hazards.
 */
export function evaluateEdgesAgainstHazards(nodesById, edges, hazards) {
  const activeHazards = hazards.filter((h) => h.active && h.verified);

  return edges.map((edge) => {
    const from = nodesById.get(edge.from);
    const to = nodesById.get(edge.to);
    const distanceKm = edge.distanceKm ?? haversineKm(from, to);

    let blocked = false;
    let riskScore = 0;
    const hazardReasons = [];

    for (const h of activeHazards) {
      if (h.targetEdgeIds?.includes(edge.id)) {
        blocked = true;
        riskScore = 1;
        hazardReasons.push(`${h.label} (${h.type})`);
        continue;
      }

      if (edge.mode === "road" && h.polygon?.length >= 3) {
        if (segmentIntersectsPolygon(from, to, h.polygon)) {
          if (h.severity >= 0.65) {
            blocked = true;
            riskScore = 1;
          } else {
            riskScore = Math.max(riskScore, h.severity);
          }
          hazardReasons.push(`${h.label} (${Math.round(h.severity * 100)}%)`);
        } else {
          const mid = {
            lat: (from.lat + to.lat) / 2,
            lng: (from.lng + to.lng) / 2,
          };
          const distKm = pointToPolygonDistanceKm(mid, h.polygon);
          if (distKm < 0.7) {
            const proximityRisk = Math.min(0.6, h.severity * (1 - distKm / 0.7));
            riskScore = Math.max(riskScore, proximityRisk);
          }
        }
      }

      if (edge.mode === "water" && h.type === "storm" && h.polygon?.length >= 3) {
        if (segmentIntersectsPolygon(from, to, h.polygon) && h.severity >= 0.85) {
          blocked = true;
          riskScore = 1;
          hazardReasons.push(`Severe storm on river: ${h.label}`);
        }
      }
    }

    const weight = blocked
      ? Infinity
      : distanceKm * (1 + riskScore * 3.5);

    return {
      ...edge,
      distanceKm,
      blocked,
      riskScore: Number(riskScore.toFixed(2)),
      weight,
      hazardReasons,
    };
  });
}

/**
 * Finds the safest shortest path using Dijkstra over allowed transport modes.
 */
export function findSafePath(
  nodes,
  edges,
  startId,
  endId,
  hazards = [],
  allowedModes = ["road"]
) {
  const nodesById = new Map(nodes.map((n) => [n.id, n]));
  if (!nodesById.has(startId) || !nodesById.has(endId)) {
    return { reachable: false, reason: "Invalid start or destination node" };
  }

  if (startId === endId) {
    const n = nodesById.get(startId);
    return {
      reachable: true,
      pathNodeIds: [startId],
      pathCoords: [{ lat: n.lat, lng: n.lng, nodeId: n.id }],
      edgeIds: [],
      distanceKm: 0,
      estimatedMinutes: 0,
      maxRiskScore: 0,
    };
  }

  const evaluatedEdges = evaluateEdgesAgainstHazards(nodesById, edges, hazards);
  const adj = new Map(nodes.map((n) => [n.id, []]));

  for (const e of evaluatedEdges) {
    if (!allowedModes.includes(e.mode) || e.blocked) continue;
    adj.get(e.from)?.push({ to: e.to, edge: e });
    if (e.bidirectional !== false) {
      adj.get(e.to)?.push({ to: e.from, edge: e });
    }
  }

  const dist = new Map(nodes.map((n) => [n.id, Infinity]));
  const prev = new Map();
  const visited = new Set();
  dist.set(startId, 0);

  while (visited.size < nodes.length) {
    let current = null;
    let bestDist = Infinity;

    for (const [nodeId, d] of dist.entries()) {
      if (!visited.has(nodeId) && d < bestDist) {
        bestDist = d;
        current = nodeId;
      }
    }

    if (current === null || bestDist === Infinity) break;
    if (current === endId) break;
    visited.add(current);

    for (const neighbor of adj.get(current) || []) {
      if (visited.has(neighbor.to)) continue;
      const alt = bestDist + neighbor.edge.weight;
      if (alt < dist.get(neighbor.to)) {
        dist.set(neighbor.to, alt);
        prev.set(neighbor.to, { from: current, edge: neighbor.edge });
      }
    }
  }

  if (!prev.has(endId)) {
    return {
      reachable: false,
      reason: `No unblocked ${allowedModes.join("/")} path from ${startId} to ${endId}`,
      evaluatedEdges,
    };
  }

  const pathNodeIds = [];
  const edgeIds = [];
  let totalKm = 0;
  let totalMinutes = 0;
  let maxRiskScore = 0;

  let cursor = endId;
  while (cursor !== startId) {
    pathNodeIds.unshift(cursor);
    const step = prev.get(cursor);
    edgeIds.unshift(step.edge.id);
    totalKm += step.edge.distanceKm;
    const speed = MODE_SPEED_KMH[step.edge.mode] || 35;
    totalMinutes += (step.edge.distanceKm / speed) * 60;
    maxRiskScore = Math.max(maxRiskScore, step.edge.riskScore);
    cursor = step.from;
  }
  pathNodeIds.unshift(startId);

  const pathCoords = pathNodeIds.map((id) => {
    const n = nodesById.get(id);
    return { lat: n.lat, lng: n.lng, nodeId: n.id };
  });

  return {
    reachable: true,
    pathNodeIds,
    pathCoords,
    edgeIds,
    distanceKm: Number(totalKm.toFixed(2)),
    estimatedMinutes: Math.max(1, Math.round(totalMinutes)),
    maxRiskScore: Number(maxRiskScore.toFixed(2)),
  };
}

/**
 * Finds the nearest graph node to an arbitrary (lat, lng) coordinate.
 */
export function findNearestNode(nodes, lat, lng, filterFn = null) {
  let best = null;
  let bestDist = Infinity;
  for (const n of nodes) {
    if (filterFn && !filterFn(n)) continue;
    const d = haversineKm({ lat, lng }, n);
    if (d < bestDist) {
      bestDist = d;
      best = n;
    }
  }
  return best;
}
