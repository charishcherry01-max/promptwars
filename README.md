# 🛡️ AEGIS Swarm — Autonomous Emergency Response & Supply Chain Logistics

**AEGIS Swarm** is a real-time, event-driven **Multi-Agent AI Platform** that coordinates emergency relief supplies during disasters (floods, cyclones, bridge collapses). It continuously monitors weather and infrastructure hazards, routes requests to regional shop/hub managers for **YES/NO** confirmation, computes safe detours, and autonomously dispatches **multi-modal relays (Truck → Boat / Cargo Drone)**—with **Pan-India** location support.

---

## ✨ Key Capabilities

1. **5-Agent Collaborative Swarm (`backend/agents/`)**
   - **TriageAgent (`triageAgent.mjs`):** Parses natural-language SOS messages and coded offline SMS (`SOS#SHELTER:...`) into structured urgency, item quantities, and cold-chain Time-To-Expire (TTE) timers. Supports **Google Gemini (`gemini-2.5-flash`)** via `GEMINI_API_KEY` with a built-in deterministic NLP fallback.
   - **HazardAgent (`hazardAgent.mjs`):** Fetches live weather from **Open-Meteo** (`open-meteo-live`), triggers anticipatory pre-positioning during heavy rain, and applies trust-score corroboration to crowdsourced damage reports.
   - **InventoryAgent (`inventoryAgent.mjs`):** Matches supplies across regional hubs, splits orders when one hub lacks stock, substitutes items (`water_tablets` for `water`), and sends **YES/NO** confirmation requests to Shop/Hub Managers—automatically escalating to the next nearest hub if a manager replies **NO**.
   - **RoutingAgent (`routingAgent.mjs`):** Runs risk-weighted Dijkstra (`findSafePath`) avoiding hazard polygons and blocked bridges, automatically switches to **Truck → Boat** or **Truck → Drone** relays when roads are severed, and **reroutes active missions mid-trip** when new hazards hit.
   - **CoordinatorAgent (`coordinatorAgent.mjs`):** Enforces an **Autonomy Max Risk** guardrail (auto-dispatching safe missions, pausing high-risk routes for 1-click human commander approval).

2. **Pan-India Digital Twin (`backend/models.mjs`, `POST /api/region`)**
   - Search **any place in India** (default: **Bharath Nagar, Hyderabad**) via OpenStreetMap Nominatim geocoding to dynamically generate a live Digital Twin road/bridge/river/hub/fleet network and fetch live local weather.

3. **Live Command Dashboard (`frontend/public/`)**
   - Real-time WebSocket (`/ws/live`) tactical SVG map, **Swarm Negotiation Feed**, **Shop / Hub Manager Inbox (YES/NO)**, **1-Click `▶ Run Auto-Demo`**, and **Click-to-Drop-Flood** simulation.

---

## 🚀 Quick Start (Zero External Dependencies)

Requires **Node.js 20+** (tested on Node v24).

```bash
# 1. Start the server (HTTP + WebSocket + Live Dashboard)
npm start
```

Open **http://localhost:8787** in your browser.

### Optional: Enable Live Google Gemini Reasoning
```powershell
$env:GEMINI_API_KEY="YOUR_GEMINI_API_KEY"
npm start
```

### Run Automated Tests
```bash
npm test
```
All **7/7** unit & integration tests pass (`tests/swarm.test.mjs`).

---

## 🔌 REST & WebSocket API

| Endpoint | Method | Purpose |
| :--- | :--- | :--- |
| `/ws/live` | `WS` | Real-time 1s state & agent log stream |
| `/api/state` | `GET` | Full Digital Twin snapshot |
| `/api/region` | `POST` | Jump Digital Twin to any place in India (`{ "query": "Bharath Nagar, Hyderabad" }`) |
| `/api/sos` | `POST` | Submit natural-language SOS or coded SMS (`{ "rawText": "..." }`) |
| `/api/manager-requests/:id/respond` | `POST` | Shop/Hub Manager reply (`{ "decision": "yes" \| "no" }`) |
| `/api/hazards` | `POST` | Report flood polygon or collapsed bridge (`{ "type": "bridge_out", "targetEdgeIds": [...] }`) |
| `/api/missions/:id/approve` | `POST` | 1-click human approval for high-risk dispatches |
| `/api/reset` | `POST` | Reset Digital Twin for repeat demos |
