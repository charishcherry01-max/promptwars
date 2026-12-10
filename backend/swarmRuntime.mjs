import { registerCoordinatorAgent, tickSimulation } from "./agents/coordinatorAgent.mjs";
import { registerHazardAgent } from "./agents/hazardAgent.mjs";
import { registerInventoryAgent } from "./agents/inventoryAgent.mjs";
import { registerRoutingAgent } from "./agents/routingAgent.mjs";
import { registerTriageAgent } from "./agents/triageAgent.mjs";
import { evaluateEdgesAgainstHazards } from "./digitalTwin/mapGraph.mjs";
import { SwarmEventBus } from "./eventBus.mjs";
import { createInitialTwinState } from "./models.mjs";

export function createSwarmRuntime() {
  let state = createInitialTwinState();
  const bus = new SwarmEventBus();

  function wireAgents() {
    bus.removeAllListeners("RAW_SOS_RECEIVED");
    bus.removeAllListeners("TRIAGED_DEMAND");
    bus.removeAllListeners("SUPPLY_RESERVED");
    bus.removeAllListeners("ROUTE_PLANNED");
    bus.removeAllListeners("HAZARD_REPORTED");
    bus.removeAllListeners("HAZARD_UPDATED");
    bus.removeAllListeners("WEATHER_TICK");
    bus.removeAllListeners("PREPOSITION_RECOMMENDED");
    bus.removeAllListeners("APPROVE_MISSION");

    registerTriageAgent(state, bus);
    registerHazardAgent(state, bus);
    registerInventoryAgent(state, bus);
    registerRoutingAgent(state, bus);
    registerCoordinatorAgent(state, bus);

    bus.logAgent({
      agent: "CoordinatorAgent",
      level: "info",
      eventType: "SWARM_ONLINE",
      message:
        "AEGIS Swarm initialized: Triage, Hazard, Inventory, Routing & Coordinator agents active on Metro River Basin Digital Twin.",
    });
  }

  wireAgents();

  function getSnapshot() {
    const nodesById = new Map(state.nodes.map((n) => [n.id, n]));
    const evaluatedEdges = evaluateEdgesAgainstHazards(
      nodesById,
      state.edges,
      state.hazards
    );
    return {
      ...state,
      evaluatedEdges,
      logs: bus.logs.slice(0, 80),
      serverTime: new Date().toISOString(),
    };
  }

  function reset(region) {
    state = createInitialTwinState(region);
    bus.logs = [];
    wireAgents();
    bus.publish("WEATHER_TICK", {});
    return getSnapshot();
  }

  function tick() {
    tickSimulation(state, bus);
  }

  return {
    get state() {
      return state;
    },
    bus,
    getSnapshot,
    reset,
    tick,
  };
}
