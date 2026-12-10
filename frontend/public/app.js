let BOUNDS = {
  minLat: 17.434,
  maxLat: 17.5,
  minLng: 78.386,
  maxLng: 78.468,
};
const WIDTH = 920;
const HEIGHT = 560;
const PAD = 42;

const VEHICLE_ICON = { truck: "🚚", boat: "🚤", drone: "🛸" };
const AGENT_BADGE = {
  TriageAgent: "🩺 Triage",
  HazardAgent: "⛈️ Hazard",
  InventoryAgent: "📦 Inventory",
  RoutingAgent: "🧭 Routing",
  CoordinatorAgent: "🧠 Coordinator",
};
const STATUS_BADGE = {
  awaiting_approval: "⏳ Awaiting Human Approval",
  en_route: "🚀 En Route",
  delivered: "✅ Delivered",
  blocked: "⛔ Corridors Blocked",
};

let currentState = null;
let dropFloodMode = false;
let authToken = localStorage.getItem("aegis_token") || "";
let currentUser = JSON.parse(localStorage.getItem("aegis_user") || "null");

const svgEl = document.getElementById("tactical-svg");
const connPill = document.getElementById("conn-pill");
const kpiStrip = document.getElementById("kpi-strip");
const mapTitle = document.getElementById("map-title");
const mapBadge = document.getElementById("map-badge");
const swarmFeedEl = document.getElementById("swarm-feed");
const missionPanelEl = document.getElementById("mission-panel");
const approvalBadge = document.getElementById("approval-badge");
const agentFilter = document.getElementById("agent-filter");
const autonomySlider = document.getElementById("autonomy-slider");
const autonomyLabel = document.getElementById("autonomy-label");
const dropFloodBtn = document.getElementById("btn-drop-flood");
const hubDialog = document.getElementById("hub-dialog");
const hubDialogBody = document.getElementById("hub-dialog-body");
const authBtn = document.getElementById("btn-auth");
const authDialog = document.getElementById("auth-dialog");
const authMsg = document.getElementById("auth-msg");

function updateAuthUi() {
  if (currentUser) {
    authBtn.textContent = `🔐 ${currentUser.label} (Sign Out)`;
  } else {
    authBtn.textContent = "🔓 Sign In (Read-Only)";
  }
}
updateAuthUi();

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function toSvg(lat, lng) {
  const x =
    PAD +
    ((lng - BOUNDS.minLng) / (BOUNDS.maxLng - BOUNDS.minLng)) * (WIDTH - PAD * 2);
  const y =
    HEIGHT -
    PAD -
    ((lat - BOUNDS.minLat) / (BOUNDS.maxLat - BOUNDS.minLat)) * (HEIGHT - PAD * 2);
  return { x, y };
}

function toLatLng(svgX, svgY) {
  const lng =
    BOUNDS.minLng +
    ((svgX - PAD) / (WIDTH - PAD * 2)) * (BOUNDS.maxLng - BOUNDS.minLng);
  const lat =
    BOUNDS.minLat +
    ((HEIGHT - PAD - svgY) / (HEIGHT - PAD * 2)) * (BOUNDS.maxLat - BOUNDS.minLat);
  return { lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)) };
}

function openHubModal(hub) {
  const rows = Object.entries(hub.inventory)
    .map(
      ([k, v]) =>
        `<tr style="border-bottom:1px solid var(--border)"><td style="padding:0.35rem 0">${escapeHtml(
          k
        )}</td><td style="padding:0.35rem 0;text-align:right;font-weight:700">${v}</td></tr>`
    )
    .join("");

  hubDialogBody.innerHTML = `
    <h1 id="hub-dialog-title" style="margin-top:0;font-size:1.1rem">🏭 ${escapeHtml(hub.name)}</h1>
    <p style="color:var(--text-muted);font-size:0.85rem">
      Elevation: ${hub.elevated ? "Elevated Safe Staging Hub" : "Low-lying Basin Hub"}
    </p>
    <table style="width:100%;border-collapse:collapse;font-size:0.85rem">
      <thead>
        <tr style="text-align:left;border-bottom:1px solid var(--border)">
          <th style="padding:0.35rem 0">Supply Item</th>
          <th style="padding:0.35rem 0;text-align:right">Available Stock</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  `;
  if (!hubDialog.open) hubDialog.showModal();
}

function renderMap(state) {
  const nodesById = new Map(state.nodes.map((n) => [n.id, n]));
  const edges = state.evaluatedEdges || state.edges || [];
  const activeSosShelters = new Set(
    (state.sosQueue || [])
      .filter((s) => s.status !== "delivered")
      .map((s) => s.targetShelterId)
  );

  const riverPoints = (state.riverPolyline || [])
    .map((p) => {
      const { x, y } = toSvg(p.lat, p.lng);
      return `${x},${y}`;
    })
    .join(" ");

  const edgesMarkup = edges
    .map((edge) => {
      const from = nodesById.get(edge.from);
      const to = nodesById.get(edge.to);
      if (!from || !to) return "";
      const p1 = toSvg(from.lat, from.lng);
      const p2 = toSvg(to.lat, to.lng);

      let stroke = edge.mode === "water" ? "#0284c7" : "#475569";
      let dash = edge.mode === "water" ? "4 5" : "";
      let width = edge.isBridge ? 5 : edge.mode === "water" ? 2 : 3;

      if (edge.blocked) {
        stroke = "#ef4444";
        dash = "6 4";
      } else if (edge.riskScore > 0.2) {
        stroke = "#f59e0b";
      }

      const midX = (p1.x + p2.x) / 2;
      const midY = (p1.y + p2.y) / 2;
      const bridgeLabel = edge.isBridge
        ? `<text x="${midX + 8}" y="${midY + 4}" fill="${
            edge.blocked ? "#fca5a5" : "#94a3b8"
          }" font-size="10" font-weight="600">${
            edge.blocked ? `✕ ${escapeHtml(edge.name)}` : escapeHtml(edge.name)
          }</text>`
        : "";

      return `<line x1="${p1.x}" y1="${p1.y}" x2="${p2.x}" y2="${p2.y}" stroke="${stroke}" stroke-width="${width}" ${
        dash ? `stroke-dasharray="${dash}"` : ""
      } stroke-opacity="${edge.mode === "water" ? 0.55 : 0.9}" />${bridgeLabel}`;
    })
    .join("");

  const hazardsMarkup = (state.hazards || [])
    .filter((h) => h.polygon && h.polygon.length >= 3)
    .map((h) => {
      const pts = h.polygon
        .map((pt) => {
          const { x, y } = toSvg(pt.lat, pt.lng);
          return `${x},${y}`;
        })
        .join(" ");
      const center = h.polygon.reduce(
        (acc, p) => ({
          lat: acc.lat + p.lat / h.polygon.length,
          lng: acc.lng + p.lng / h.polygon.length,
        }),
        { lat: 0, lng: 0 }
      );
      const c = toSvg(center.lat, center.lng);
      return `<polygon points="${pts}" fill="${
        h.verified ? "#ef4444" : "#f59e0b"
      }" fill-opacity="${h.verified ? 0.25 : 0.14}" stroke="${
        h.verified ? "#ef4444" : "#f59e0b"
      }" stroke-width="2" ${
        h.verified ? "" : 'stroke-dasharray="5 4"'
      } /><text x="${c.x}" y="${c.y}" text-anchor="middle" fill="#fecaca" font-size="10" font-weight="700">${
        h.verified ? "⚠ " : "? "
      }${escapeHtml(h.label)}</text>`;
    })
    .join("");

  const routesMarkup = (state.missions || [])
    .filter((m) => m.status === "en_route" || m.status === "awaiting_approval")
    .flatMap((m) =>
      m.plan.legs.map((leg) => {
        const pts = (leg.pathCoords || [])
          .map((c) => {
            const { x, y } = toSvg(c.lat, c.lng);
            return `${x},${y}`;
          })
          .join(" ");
        const isRelay = leg.vehicleType !== "truck";
        return `<polyline points="${pts}" fill="none" stroke="${
          isRelay ? "#c084fc" : "#22d3ee"
        }" stroke-width="3.5" ${
          isRelay ? 'stroke-dasharray="7 4"' : ""
        } stroke-opacity="0.95" />`;
      })
    )
    .join("");

  const junctionsMarkup = state.nodes
    .filter((n) => n.type === "junction" || n.type === "dock")
    .map((n) => {
      const { x, y } = toSvg(n.lat, n.lng);
      return `<circle cx="${x}" cy="${y}" r="${
        n.type === "dock" ? 4.5 : 3.5
      }" fill="${n.type === "dock" ? "#38bdf8" : "#64748b"}" />`;
    })
    .join("");

  const hubsMarkup = state.hubs
    .map((hub) => {
      const { x, y } = toSvg(hub.lat, hub.lng);
      return `<g data-hub-id="${escapeHtml(hub.id)}" tabindex="0" role="button" aria-label="Inspect ${escapeHtml(
        hub.name
      )} inventory" style="cursor:pointer">
        <rect x="${x - 10}" y="${y - 10}" width="20" height="20" rx="4" fill="#10b981" stroke="#ecfdf5" stroke-width="1.5" />
        <text x="${x}" y="${y + 4}" text-anchor="middle" font-size="11" font-weight="700" fill="#052e16">H</text>
        <text x="${x}" y="${y - 15}" text-anchor="middle" font-size="11" font-weight="700" fill="#a7f3d0">${escapeHtml(
          hub.name
        )}</text>
      </g>`;
    })
    .join("");

  const sheltersMarkup = state.shelters
    .map((s) => {
      const { x, y } = toSvg(s.lat, s.lng);
      const hasSos = activeSosShelters.has(s.id);
      return `<g>
        ${
          hasSos
            ? `<circle class="sos-pulse" cx="${x}" cy="${y}" r="18" fill="none" stroke="#f97316" stroke-width="2" stroke-dasharray="4 3" />`
            : ""
        }
        <circle cx="${x}" cy="${y}" r="10" fill="${
        hasSos ? "#ea580c" : "#f59e0b"
      }" stroke="#fff7ed" stroke-width="1.5" />
        <text x="${x}" y="${y + 3.5}" text-anchor="middle" font-size="10" font-weight="800" fill="#090e17">S</text>
        <text x="${x}" y="${y + 22}" text-anchor="middle" font-size="11" font-weight="700" fill="#fed7aa">${escapeHtml(
          s.name
        )}</text>
      </g>`;
    })
    .join("");

  const vehiclesMarkup = state.vehicles
    .map((v) => {
      const { x, y } = toSvg(v.lat, v.lng);
      const moving = v.status === "en_route";
      return `<g>
        <circle cx="${x}" cy="${y}" r="${moving ? 13 : 10}" fill="${
        moving ? "#0ea5e9" : "#334155"
      }" stroke="${moving ? "#e0f2fe" : "#94a3b8"}" stroke-width="1.5" />
        <text x="${x}" y="${y + 4}" text-anchor="middle" font-size="12">${
        VEHICLE_ICON[v.type] || "🚐"
      }</text>
        <text x="${x + 15}" y="${y + 3}" font-size="10" font-weight="700" fill="${
        moving ? "#7dd3fc" : "#cbd5e1"
      }">${escapeHtml(v.id)}</text>
      </g>`;
    })
    .join("");

  svgEl.style.cursor = dropFloodMode ? "crosshair" : "default";
  svgEl.innerHTML = `
    <defs>
      <pattern id="grid" width="46" height="46" patternUnits="userSpaceOnUse">
        <path d="M 46 0 L 0 0 0 46" fill="none" stroke="#1e293b" stroke-width="0.8" />
      </pattern>
    </defs>
    <rect width="${WIDTH}" height="${HEIGHT}" fill="#0b1322" />
    <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#grid)" />
    ${
      riverPoints
        ? `<polyline points="${riverPoints}" fill="none" stroke="#0ea5e9" stroke-opacity="0.24" stroke-width="34" stroke-linecap="round" stroke-linejoin="round" />`
        : ""
    }
    ${edgesMarkup}
    ${hazardsMarkup}
    ${routesMarkup}
    ${junctionsMarkup}
    ${hubsMarkup}
    ${sheltersMarkup}
    ${vehiclesMarkup}
  `;

  mapBadge.textContent = dropFloodMode
    ? "🌊 Click anywhere on map to drop Flash Flood"
    : `${state.vehicles.filter((v) => v.status === "en_route").length} active units`;
}

function render(state) {
  currentState = state;
  if (state.bounds) BOUNDS = state.bounds;
  if (mapTitle && state.regionName) {
    mapTitle.textContent = `🗺️ ${state.regionName} (${state.center?.lat}, ${state.center?.lng}) — Live Digital Twin`;
  }

  kpiStrip.innerHTML = `
    <span class="badge">🌧️ Rain: ${state.weather?.rainfallMmHr ?? 0} mm/h (${escapeHtml(
    state.weather?.source || ""
  )})</span>
    <span class="badge">💨 Wind: ${state.weather?.windKmh ?? 0} km/h</span>
    <span class="badge">⚠️ Hazards: ${(state.hazards || []).filter((h) => h.verified).length} active</span>
    <span class="badge">📦 Delivered: ${(state.missions || []).filter((m) => m.status === "delivered").length}</span>
  `;

  autonomySlider.value = String(state.autonomyThreshold ?? 0.55);
  autonomyLabel.textContent = `Autonomy Max Risk: ${Math.round(
    (state.autonomyThreshold ?? 0.55) * 100
  )}%`;

  renderMap(state);

  const selectedAgent = agentFilter.value;
  const logs =
    selectedAgent === "ALL"
      ? state.logs || []
      : (state.logs || []).filter((l) => l.agent === selectedAgent);

  swarmFeedEl.innerHTML = logs.length
    ? logs
        .map(
          (entry) => `
          <div class="log-card level-${escapeHtml(entry.level)}">
            <div style="display:flex;justify-content:space-between;margin-bottom:0.2rem;font-size:0.73rem;color:var(--text-muted)">
              <strong>${escapeHtml(AGENT_BADGE[entry.agent] || entry.agent)}</strong>
              <span>${new Date(entry.timestamp).toLocaleTimeString()}</span>
            </div>
            <div>${escapeHtml(entry.message)}</div>
          </div>`
        )
        .join("")
    : `<p style="color:var(--text-muted);font-size:0.82rem">No agent logs matching filter.</p>`;

  const missions = state.missions || [];
  const pendingManagerReqs = (state.managerRequests || []).filter(
    (r) => r.status === "pending_manager"
  );
  const pendingCount =
    missions.filter((m) => m.status === "awaiting_approval").length +
    pendingManagerReqs.length;
  approvalBadge.textContent = `${pendingCount} pending action`;

  const managerInboxHtml = pendingManagerReqs.length
    ? `<div style="margin-bottom:0.65rem">
        <div style="font-size:0.78rem;font-weight:700;margin-bottom:0.35rem">🏪 Shop / Hub Manager Inbox (Awaiting YES/NO)</div>
        ${pendingManagerReqs
          .map(
            (r) => `
          <div class="mission-card awaiting">
            <div style="display:flex;justify-content:space-between;gap:0.5rem;margin-bottom:0.25rem">
              <strong>${escapeHtml(r.hubName)}</strong>
              <span class="badge">For ${escapeHtml(r.targetShelterName)}</span>
            </div>
            <div style="color:var(--text-muted);font-size:0.76rem">
              Requested: ${escapeHtml(
                Object.entries(r.items)
                  .map(([k, v]) => `${v} ${k}`)
                  .join(", ")
              )}
            </div>
            <div style="display:flex;gap:0.45rem;margin-top:0.45rem">
              <button type="button" class="btn-primary" data-mgr-id="${escapeHtml(
                r.id
              )}" data-mgr-decision="yes">✅ YES (Approve &amp; Dispatch)</button>
              <button type="button" class="btn-danger" data-mgr-id="${escapeHtml(
                r.id
              )}" data-mgr-decision="no">❌ NO (Decline)</button>
            </div>
          </div>`
          )
          .join("")}
      </div>`
    : "";

  const missionsHtml = missions.length
    ? missions
        .map((m) => {
          const itemsStr = Object.entries(m.items)
            .map(([k, v]) => `${v} ${k}`)
            .join(", ");
          const routeTag = m.plan.multimodal
            ? `🔀 Truck → ${escapeHtml(m.plan.relayMode.toUpperCase())} Relay (${escapeHtml(
                m.plan.handoffNodeName
              )})`
            : `🚚 Direct Road (${escapeHtml(m.plan.primaryVehicleId)})`;

          return `
            <div class="mission-card ${m.status === "awaiting_approval" ? "awaiting" : ""}">
              <div style="display:flex;justify-content:space-between;gap:0.5rem;margin-bottom:0.3rem">
                <strong>${escapeHtml(m.id)} → ${escapeHtml(m.targetShelterName)}</strong>
                <span class="badge">${escapeHtml(STATUS_BADGE[m.status] || m.status)}</span>
              </div>
              <div style="color:var(--text-muted);font-size:0.76rem">
                From: <strong>${escapeHtml(m.hubName)}</strong> | Cargo: ${escapeHtml(itemsStr)}
              </div>
              <div style="display:flex;flex-wrap:wrap;gap:0.4rem;margin-top:0.35rem;align-items:center">
                <span class="badge">${routeTag}</span>
                <span class="badge">⏱️ ETA ${m.plan.estimatedMinutes}m (${m.plan.distanceKm} km)</span>
                <span class="badge">⚠️ Risk ${Math.round(m.plan.maxRiskScore * 100)}%</span>
                ${
                  m.coldChain
                    ? `<span class="badge">❄️ Cold-Chain TTE: ${m.tteRemainingMin}m</span>`
                    : ""
                }
              </div>
              ${
                m.status === "awaiting_approval"
                  ? `<div style="margin-top:0.5rem"><button type="button" class="btn-warn" data-approve-id="${escapeHtml(
                      m.id
                    )}">✓ Approve High-Risk Dispatch (${escapeHtml(
                      m.plan.primaryVehicleId
                    )})</button></div>`
                  : ""
              }
            </div>`;
        })
        .join("")
    : `<p style="color:var(--text-muted);font-size:0.82rem">Fleet standing by. Dispatch an SOS to watch the swarm coordinate.</p>`;

  const fleetHtml = `
    <div style="margin-top:0.65rem;padding-top:0.5rem;border-top:1px solid var(--border);font-size:0.76rem">
      <strong>Fleet Telemetry</strong>
      <div class="fleet-grid">
        ${state.vehicles
          .map(
            (v) => `
          <div class="fleet-card">
            <div style="font-weight:700">${escapeHtml(v.id)} (${escapeHtml(v.type)})</div>
            <div style="color:var(--text-muted)">${escapeHtml(v.status.toUpperCase())} · Fuel ${
              v.fuelPct
            }%${v.coldChain ? " · ❄️" : ""}</div>
          </div>`
          )
          .join("")}
      </div>
    </div>`;

  missionPanelEl.innerHTML = managerInboxHtml + missionsHtml + fleetHtml;
}

async function postJson(url, body = {}) {
  const headers = { "Content-Type": "application/json" };
  if (authToken) headers.Authorization = `Bearer ${authToken}`;
  const res = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 403 || res.status === 401) {
    authMsg.textContent = data.error || "Please sign in with the required role.";
    if (!authDialog.open) authDialog.showModal();
  }
  return data;
}

// Auth bindings
authBtn.addEventListener("click", async () => {
  if (currentUser) {
    await postJson("/api/auth/logout");
    authToken = "";
    currentUser = null;
    localStorage.removeItem("aegis_token");
    localStorage.removeItem("aegis_user");
    updateAuthUi();
    return;
  }
  authMsg.textContent = "Sign in as Commander, Shop Manager, or Driver.";
  if (!authDialog.open) authDialog.showModal();
});

async function performLogin(username, password) {
  const res = await fetch("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    authMsg.textContent = data.error || "Login failed";
    return;
  }
  authToken = data.token;
  currentUser = data.user;
  localStorage.setItem("aegis_token", authToken);
  localStorage.setItem("aegis_user", JSON.stringify(currentUser));
  updateAuthUi();
  if (authDialog.open) authDialog.close();
}

document.getElementById("auth-form").addEventListener("submit", (e) => {
  e.preventDefault();
  performLogin(
    document.getElementById("auth-user").value.trim(),
    document.getElementById("auth-pass").value
  );
});

authDialog.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-demo-role]");
  if (!btn) return;
  const res = await fetch("/api/auth/demo", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ role: btn.dataset.demoRole }),
  });
  const data = await res.json().catch(() => ({}));
  if (res.ok && data.token) {
    authToken = data.token;
    currentUser = data.user;
    localStorage.setItem("aegis_token", authToken);
    localStorage.setItem("aegis_user", JSON.stringify(currentUser));
    updateAuthUi();
    if (authDialog.open) authDialog.close();
  }
});

svgEl.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" && e.key !== " ") return;
  const hubGroup = e.target.closest("[data-hub-id]");
  if (hubGroup && currentState) {
    e.preventDefault();
    const hub = currentState.hubs.find((h) => h.id === hubGroup.dataset.hubId);
    if (hub) openHubModal(hub);
  }
});

// Event bindings
document.getElementById("region-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = document.getElementById("region-input");
  const query = input.value.trim();
  if (!query) return;
  const res = await postJson("/api/region", { query });
  if (res && res.nodes) {
    render(res);
  } else if (res && res.error) {
    alert(res.error);
  }
});

document.getElementById("sos-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = document.getElementById("sos-input");
  if (!input.value.trim()) return;
  await postJson("/api/sos", { rawText: input.value.trim() });
});

document.getElementById("btn-sms").addEventListener("click", () => {
  postJson("/api/sos", {
    rawText: "SOS#SHELTER:shelter-delta#WATER:240#MEDKITS:30",
  });
});

document.getElementById("btn-bridge").addEventListener("click", () => {
  postJson("/api/hazards", {
    type: "bridge_out",
    label: "Central Metro Bridge Collapsed",
    severity: 1.0,
    official: true,
    targetEdgeIds: ["e-br-central"],
  });
});

document.getElementById("btn-sever-all").addEventListener("click", () => {
  postJson("/api/hazards", {
    type: "bridge_out",
    label: "All 3 River Bridges Severed",
    severity: 1.0,
    official: true,
    targetEdgeIds: ["e-br-west", "e-br-central", "e-br-east"],
  });
});

dropFloodBtn.addEventListener("click", () => {
  dropFloodMode = !dropFloodMode;
  dropFloodBtn.classList.toggle("btn-active", dropFloodMode);
  dropFloodBtn.textContent = dropFloodMode
    ? "🌊 Click Map to Drop Flood (ON)"
    : "🌊 Drop Flood on Map";
  if (currentState) renderMap(currentState);
});

svgEl.addEventListener("click", (e) => {
  const hubGroup = e.target.closest("[data-hub-id]");
  if (hubGroup && currentState) {
    const hub = currentState.hubs.find((h) => h.id === hubGroup.dataset.hubId);
    if (hub) openHubModal(hub);
    return;
  }
  if (!dropFloodMode) return;
  const rect = svgEl.getBoundingClientRect();
  const svgX = (e.clientX - rect.left) * (WIDTH / rect.width);
  const svgY = (e.clientY - rect.top) * (HEIGHT / rect.height);
  const { lat, lng } = toLatLng(svgX, svgY);
  dropFloodMode = false;
  dropFloodBtn.classList.remove("btn-active");
  dropFloodBtn.textContent = "🌊 Drop Flood on Map";
  postJson("/api/hazards", {
    type: "flood",
    label: `Flash Flood (${lat.toFixed(3)}, ${lng.toFixed(3)})`,
    lat,
    lng,
    radiusKm: 0.75,
    severity: 0.85,
    official: true,
  });
});

missionPanelEl.addEventListener("click", (e) => {
  const mgrBtn = e.target.closest("[data-mgr-id]");
  if (mgrBtn) {
    postJson(`/api/manager-requests/${mgrBtn.dataset.mgrId}/respond`, {
      decision: mgrBtn.dataset.mgrDecision,
    });
    return;
  }
  const btn = e.target.closest("[data-approve-id]");
  if (!btn) return;
  postJson(`/api/missions/${btn.dataset.approveId}/approve`);
});

autonomySlider.addEventListener("input", (e) => {
  const val = Number(e.target.value);
  autonomyLabel.textContent = `Autonomy Max Risk: ${Math.round(val * 100)}%`;
  postJson("/api/settings", { autonomyThreshold: val });
});

agentFilter.addEventListener("change", () => {
  if (currentState) render(currentState);
});

document.getElementById("btn-auto-demo").addEventListener("click", async () => {
  const btn = document.getElementById("btn-auto-demo");
  btn.disabled = true;
  btn.textContent = "⏳ Demo Running...";
  try {
    await postJson("/api/reset");
    await new Promise((r) => setTimeout(r, 400));
    await postJson("/api/sos", {
      rawText: "St. Mary Clinic flooded! Need 25 insulin vials and 150L water ASAP!",
    });
    await new Promise((r) => setTimeout(r, 1400));
    const snap = await (await fetch("/api/state")).json();
    for (const req of (snap.managerRequests || []).filter((r) => r.status === "pending_manager")) {
      await postJson(`/api/manager-requests/${req.id}/respond`, { decision: "yes" });
    }
    await new Promise((r) => setTimeout(r, 3200));
    await postJson("/api/hazards", {
      type: "bridge_out",
      label: "All 3 River Bridges Severed",
      severity: 1.0,
      official: true,
      targetEdgeIds: ["e-br-west", "e-br-central", "e-br-east"],
    });
  } finally {
    btn.disabled = false;
    btn.textContent = "▶ Run Auto-Demo";
  }
});

document.getElementById("btn-reset").addEventListener("click", async () => {
  const snap = await postJson("/api/reset");
  if (snap && snap.nodes) render(snap);
});

// Connect WebSocket + initial REST fetch
async function bootstrap() {
  try {
    const res = await fetch("/api/state");
    if (res.ok) render(await res.json());
  } catch {
    // WebSocket retry will catch up
  }

  function connectWs() {
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${window.location.host}/ws/live`);
    ws.onopen = () => {
      connPill.textContent = "🟢 Live Swarm Connected";
    };
    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        if (msg.type === "STATE_SNAPSHOT") render(msg.payload);
      } catch {
        // ignore
      }
    };
    ws.onclose = () => {
      connPill.textContent = "🟡 Reconnecting...";
      setTimeout(connectWs, 2000);
    };
  }
  connectWs();
}

bootstrap();
