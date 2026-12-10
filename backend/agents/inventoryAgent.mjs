import { haversineKm } from "../digitalTwin/geometry.mjs";
import { ITEM_CATALOG } from "../models.mjs";

/**
 * Finds candidate hubs for requested items (with split-order coalition & substitutions),
 * excluding any hubs that already rejected this SOS.
 */
export function allocateInventory(hubs, shelter, requestedItems, excludeHubIds = []) {
  const sortedHubs = [...hubs]
    .filter((h) => !excludeHubIds.includes(h.id))
    .sort((a, b) => haversineKm(a, shelter) - haversineKm(b, shelter));

  const remaining = { ...requestedItems };
  const reservations = [];
  const substitutions = [];

  for (const [itemKey, neededQty] of Object.entries(remaining)) {
    let stillNeeded = neededQty;

    for (const hub of sortedHubs) {
      if (stillNeeded <= 0) break;
      const available = hub.inventory[itemKey] || 0;
      if (available <= 0) continue;

      const take = Math.min(available, stillNeeded);
      stillNeeded -= take;

      let res = reservations.find((r) => r.hubId === hub.id);
      if (!res) {
        res = { hubId: hub.id, hubName: hub.name, hubNodeId: hub.nodeId, items: {} };
        reservations.push(res);
      }
      res.items[itemKey] = (res.items[itemKey] || 0) + take;
    }

    if (stillNeeded > 0) {
      const subs = ITEM_CATALOG[itemKey]?.substitutes || [];
      for (const subKey of subs) {
        for (const hub of sortedHubs) {
          if (stillNeeded <= 0) break;
          const availSub = hub.inventory[subKey] || 0;
          if (availSub <= 0) continue;
          const take = Math.min(availSub, stillNeeded);
          stillNeeded -= take;

          let res = reservations.find((r) => r.hubId === hub.id);
          if (!res) {
            res = { hubId: hub.id, hubName: hub.name, hubNodeId: hub.nodeId, items: {} };
            reservations.push(res);
          }
          res.items[subKey] = (res.items[subKey] || 0) + take;
          substitutions.push(`${take} ${subKey} substituted for ${itemKey} at ${hub.name}`);
        }
      }
    }
  }

  return { reservations, substitutions };
}

function sendManagerRequestsForSos(state, bus, sos, excludeHubIds = []) {
  const shelter = state.shelters.find((s) => s.id === sos.targetShelterId) || state.shelters[0];
  const { reservations, substitutions } = allocateInventory(
    state.hubs,
    shelter,
    sos.items,
    excludeHubIds
  );

  if (reservations.length === 0) {
    bus.logAgent({
      agent: "InventoryAgent",
      level: "error",
      eventType: "STOCK_DEPLETED",
      message: `No remaining shop/hub has stock for ${sos.id} (${sos.targetShelterName}). Escalating to regional command.`,
    });
    return;
  }

  for (const res of reservations) {
    const req = {
      id: `MGR-${Date.now().toString().slice(-5)}-${Math.random().toString(36).slice(2, 5)}`,
      sosId: sos.id,
      hubId: res.hubId,
      hubName: res.hubName,
      hubNodeId: res.hubNodeId,
      targetShelterName: sos.targetShelterName,
      items: res.items,
      substitutions,
      status: "pending_manager",
      createdAt: new Date().toISOString(),
    };
    state.managerRequests.unshift(req);

    bus.logAgent({
      agent: "InventoryAgent",
      level: "info",
      eventType: "MANAGER_REQUEST_SENT",
      message: `Sent order to Manager at ${res.hubName} for ${sos.targetShelterName}: ${Object.entries(
        res.items
      )
        .map(([k, v]) => `${v} ${k}`)
        .join(", ")}. Awaiting Manager YES/NO.`,
    });
  }
}

export function registerInventoryAgent(state, bus) {
  bus.on("TRIAGED_DEMAND", ({ sos }) => {
    sos.rejectedHubIds = sos.rejectedHubIds || [];
    sendManagerRequestsForSos(state, bus, sos, sos.rejectedHubIds);
  });

  bus.on("MANAGER_RESPONSE", ({ requestId, decision }) => {
    const req = state.managerRequests.find((r) => r.id === requestId);
    if (!req || req.status !== "pending_manager") return;

    const sos = state.sosQueue.find((s) => s.id === req.sosId);
    if (!sos) return;

    if (decision === "yes") {
      const hub = state.hubs.find((h) => h.id === req.hubId);
      if (hub) {
        for (const [k, qty] of Object.entries(req.items)) {
          hub.inventory[k] = Math.max(0, (hub.inventory[k] || 0) - qty);
        }
      }
      req.status = "approved";
      bus.logAgent({
        agent: "InventoryAgent",
        level: "success",
        eventType: "MANAGER_APPROVED",
        message: `Manager at ${req.hubName} replied YES! Releasing stock & notifying ${req.targetShelterName} — dispatching now.`,
      });
      bus.publish("SUPPLY_RESERVED", {
        sos,
        reservation: {
          hubId: req.hubId,
          hubName: req.hubName,
          hubNodeId: req.hubNodeId,
          items: req.items,
        },
      });
    } else {
      req.status = "rejected";
      sos.rejectedHubIds = sos.rejectedHubIds || [];
      sos.rejectedHubIds.push(req.hubId);
      bus.logAgent({
        agent: "InventoryAgent",
        level: "warn",
        eventType: "MANAGER_REJECTED",
        message: `Manager at ${req.hubName} replied NO. Re-routing request to next nearest shop/hub...`,
      });
      sendManagerRequestsForSos(state, bus, sos, sos.rejectedHubIds);
    }
  });
}
