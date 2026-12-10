import { EventEmitter } from "node:events";

/**
 * In-process async Pub/Sub Event Bus for the multi-agent swarm.
 * Stores structured agent negotiation logs for real-time dashboard streaming.
 */
export class SwarmEventBus extends EventEmitter {
  constructor(maxLogs = 250) {
    super();
    this.setMaxListeners(50);
    this.logs = [];
    this.maxLogs = maxLogs;
    this.listenersByBroadcast = new Set();
  }

  logAgent({ agent, level = "info", eventType, message, metadata = {} }) {
    const entry = {
      id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
      agent,
      level,
      eventType,
      message,
      metadata,
    };
    this.logs.unshift(entry);
    if (this.logs.length > this.maxLogs) {
      this.logs.length = this.maxLogs;
    }
    this.emit("SWARM_LOG", entry);
    return entry;
  }

  publish(eventType, payload) {
    this.emit(eventType, payload);
  }
}
