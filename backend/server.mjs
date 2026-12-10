import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createSwarmRuntime } from "./swarmRuntime.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, "../frontend/dist");
const PUBLIC_DIR = path.resolve(__dirname, "../frontend/public");
const STATIC_DIR = fs.existsSync(DIST_DIR) ? DIST_DIR : PUBLIC_DIR;
const PORT = Number(process.env.PORT || 8787);

const runtime = createSwarmRuntime();
const wsClients = new Set();
const sessions = new Map();

const USERS = [
  { username: "commander", password: process.env.CMD_PASSWORD || "aegis-cmd-2026", role: "commander", label: "Incident Commander" },
  { username: "manager", password: process.env.MGR_PASSWORD || "aegis-mgr-2026", role: "manager", label: "Shop / Hub Manager" },
  { username: "driver", password: process.env.DRV_PASSWORD || "aegis-drv-2026", role: "driver", label: "Field Fleet Driver" },
];

function getAuthUser(req) {
  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  return token ? sessions.get(token) || null : null;
}

function encodeWsFrame(payloadText) {
  const payload = Buffer.from(payloadText, "utf8");
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function broadcastSnapshot() {
  if (wsClients.size === 0) return;
  const frame = encodeWsFrame(
    JSON.stringify({ type: "STATE_SNAPSHOT", payload: runtime.getSnapshot() })
  );
  for (const socket of wsClients) {
    if (!socket.destroyed && socket.writable) {
      socket.write(frame);
    } else {
      wsClients.delete(socket);
    }
  }
}

runtime.bus.on("SWARM_LOG", () => {
  broadcastSnapshot();
});

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 1_000_000) reject(new Error("Payload too large"));
    });
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws: wss:; img-src 'self' data:",
};

const loginAttempts = new Map();

function checkRateLimit(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip) || { count: 0, resetAt: now + 60_000 };
  if (now > entry.resetAt) {
    entry.count = 0;
    entry.resetAt = now + 60_000;
  }
  entry.count += 1;
  loginAttempts.set(ip, entry);
  return entry.count <= 15;
}

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a || ""));
  const bufB = Buffer.from(String(b || ""));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,Authorization",
  });
  res.end(JSON.stringify(data));
}

const INDIA_FALLBACK_PLACES = {
  "bharath nagar": { name: "Bharath Nagar, Hyderabad", lat: 17.466, lng: 78.427 },
  hyderabad: { name: "Hyderabad, Telangana", lat: 17.385, lng: 78.4867 },
  bengaluru: { name: "Bengaluru, Karnataka", lat: 12.9716, lng: 77.5946 },
  bangalore: { name: "Bengaluru, Karnataka", lat: 12.9716, lng: 77.5946 },
  mumbai: { name: "Mumbai, Maharashtra", lat: 19.076, lng: 72.8777 },
  delhi: { name: "New Delhi, Delhi", lat: 28.6139, lng: 77.209 },
  chennai: { name: "Chennai, Tamil Nadu", lat: 13.0827, lng: 80.2707 },
  kolkata: { name: "Kolkata, West Bengal", lat: 22.5726, lng: 88.3639 },
  pune: { name: "Pune, Maharashtra", lat: 18.5204, lng: 73.8567 },
  kochi: { name: "Kochi, Kerala", lat: 9.9312, lng: 76.2673 },
  wayanad: { name: "Wayanad, Kerala", lat: 11.6854, lng: 76.132 },
  guwahati: { name: "Guwahati, Assam", lat: 26.1445, lng: 91.7362 },
  patna: { name: "Patna, Bihar", lat: 25.5941, lng: 85.1376 },
  bhubaneswar: { name: "Bhubaneswar, Odisha", lat: 20.2961, lng: 85.8245 },
  ahmedabad: { name: "Ahmedabad, Gujarat", lat: 23.0225, lng: 72.5714 },
  jaipur: { name: "Jaipur, Rajasthan", lat: 26.9124, lng: 75.7873 },
};

async function resolveIndianPlace(query) {
  const q = String(query || "").trim();
  const lower = q.toLowerCase();

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(
      q + ", India"
    )}&format=json&limit=1`;
    const res = await fetch(url, {
      headers: { "User-Agent": "AEGIS-Swarm-Logistics/1.0" },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (res.ok) {
      const results = await res.json();
      if (Array.isArray(results) && results.length > 0) {
        return {
          name: results[0].display_name.split(",").slice(0, 2).join(", "),
          lat: Number(Number(results[0].lat).toFixed(5)),
          lng: Number(Number(results[0].lon).toFixed(5)),
        };
      }
    }
  } catch {
    // Fall back to built-in Indian places
  }

  for (const [key, val] of Object.entries(INDIA_FALLBACK_PLACES)) {
    if (lower.includes(key)) return val;
  }
  return null;
}

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    });
    res.end();
    return;
  }

  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const pathname = url.pathname;

  try {
    if (req.method === "POST" && pathname === "/api/auth/login") {
      const ip = req.socket.remoteAddress || "unknown";
      if (!checkRateLimit(ip)) {
        return sendJson(res, 429, { error: "Too many login attempts. Try again in 1 minute." });
      }
      const body = await readJsonBody(req);
      const found = USERS.find(
        (u) => u.username === body.username && safeEqual(u.password, body.password)
      );
      if (!found) {
        return sendJson(res, 401, { error: "Invalid username or password" });
      }
      const token = crypto.randomBytes(24).toString("hex");
      const user = { username: found.username, role: found.role, label: found.label };
      sessions.set(token, user);
      return sendJson(res, 200, { token, user });
    }

    if (req.method === "POST" && pathname === "/api/auth/demo") {
      const body = await readJsonBody(req);
      const found = USERS.find((u) => u.role === body.role);
      if (!found) return sendJson(res, 400, { error: "Invalid demo role" });
      const token = crypto.randomBytes(24).toString("hex");
      const user = { username: found.username, role: found.role, label: found.label };
      sessions.set(token, user);
      return sendJson(res, 200, { token, user });
    }

    if (req.method === "POST" && pathname === "/api/auth/logout") {
      const auth = req.headers.authorization || "";
      const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
      if (token) sessions.delete(token);
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === "GET" && pathname === "/api/auth/me") {
      const user = getAuthUser(req);
      return sendJson(res, 200, { user });
    }

    if (req.method === "GET" && pathname === "/api/state") {
      return sendJson(res, 200, runtime.getSnapshot());
    }

    if (req.method === "POST" && pathname === "/api/sos") {
      const user = getAuthUser(req);
      if (!user || !["commander", "manager"].includes(user.role)) {
        return sendJson(res, 403, { error: "Sign in as Commander or Manager to dispatch SOS" });
      }
      const body = await readJsonBody(req);
      if (!body.rawText) return sendJson(res, 400, { error: "rawText is required" });
      runtime.bus.publish("RAW_SOS_RECEIVED", {
        rawText: body.rawText,
        targetShelterId: body.targetShelterId,
      });
      return sendJson(res, 202, { ok: true });
    }

    if (req.method === "POST" && pathname === "/api/hazards") {
      const user = getAuthUser(req);
      if (!user || user.role !== "commander") {
        return sendJson(res, 403, { error: "Sign in as Incident Commander to report/verify hazards" });
      }
      const body = await readJsonBody(req);
      runtime.bus.publish("HAZARD_REPORTED", body);
      broadcastSnapshot();
      return sendJson(res, 201, { ok: true, state: runtime.getSnapshot() });
    }

    if (req.method === "POST" && pathname === "/api/weather/tick") {
      runtime.bus.publish("WEATHER_TICK", {});
      return sendJson(res, 202, { ok: true });
    }

    if (req.method === "POST" && /^\/api\/missions\/[^/]+\/approve$/.test(pathname)) {
      const user = getAuthUser(req);
      if (!user || user.role !== "commander") {
        return sendJson(res, 403, { error: "Sign in as Incident Commander to approve high-risk dispatches" });
      }
      const missionId = pathname.split("/")[3];
      runtime.bus.publish("APPROVE_MISSION", { missionId });
      broadcastSnapshot();
      return sendJson(res, 200, { ok: true, state: runtime.getSnapshot() });
    }

    if (req.method === "POST" && /^\/api\/manager-requests\/[^/]+\/respond$/.test(pathname)) {
      const user = getAuthUser(req);
      if (!user || !["commander", "manager"].includes(user.role)) {
        return sendJson(res, 403, { error: "Sign in as Shop/Hub Manager or Commander to reply YES/NO" });
      }
      const requestId = pathname.split("/")[3];
      const body = await readJsonBody(req);
      const decision = body.decision === "yes" ? "yes" : "no";
      runtime.bus.publish("MANAGER_RESPONSE", { requestId, decision });
      broadcastSnapshot();
      return sendJson(res, 200, { ok: true, state: runtime.getSnapshot() });
    }

    if (req.method === "POST" && pathname === "/api/settings") {
      const user = getAuthUser(req);
      if (!user || user.role !== "commander") {
        return sendJson(res, 403, { error: "Sign in as Incident Commander to change autonomy settings" });
      }
      const body = await readJsonBody(req);
      if (typeof body.autonomyThreshold === "number") {
        runtime.state.autonomyThreshold = Math.min(1, Math.max(0, body.autonomyThreshold));
      }
      if (typeof body.prePositioningEnabled === "boolean") {
        runtime.state.prePositioningEnabled = body.prePositioningEnabled;
      }
      broadcastSnapshot();
      return sendJson(res, 200, { ok: true, state: runtime.getSnapshot() });
    }

    if (req.method === "POST" && pathname === "/api/reset") {
      const user = getAuthUser(req);
      if (!user || user.role !== "commander") {
        return sendJson(res, 403, { error: "Sign in as Incident Commander to reset twin" });
      }
      const snap = runtime.reset();
      broadcastSnapshot();
      return sendJson(res, 200, snap);
    }

    if (req.method === "POST" && pathname === "/api/region") {
      const user = getAuthUser(req);
      if (!user || user.role !== "commander") {
        return sendJson(res, 403, { error: "Sign in as Incident Commander to switch region" });
      }
      const body = await readJsonBody(req);
      let region = null;
      if (typeof body.lat === "number" && typeof body.lng === "number") {
        region = { name: body.name || "Custom India Location", lat: body.lat, lng: body.lng };
      } else if (body.query) {
        region = await resolveIndianPlace(body.query);
      }
      if (!region) {
        return sendJson(res, 404, { error: "Could not locate that place in India. Try adding city/state." });
      }
      const snap = runtime.reset(region);
      broadcastSnapshot();
      return sendJson(res, 200, snap);
    }

    // Serve built or static frontend assets
    if (fs.existsSync(STATIC_DIR)) {
      const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
      const filePath = path.join(STATIC_DIR, rel);
      if (filePath.startsWith(STATIC_DIR) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        const ext = path.extname(filePath);
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
        });
        fs.createReadStream(filePath).pipe(res);
        return;
      }
      const fallbackIndex = path.join(STATIC_DIR, "index.html");
      if (fs.existsSync(fallbackIndex)) {
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          "Content-Type": "text/html; charset=utf-8",
        });
        fs.createReadStream(fallbackIndex).pipe(res);
        return;
      }
    }

    sendJson(res, 404, { error: "Not found" });
  } catch (err) {
    sendJson(res, 500, { error: err.message || "Internal server error" });
  }
});

// Zero-dependency RFC 6455 WebSocket upgrade handler on /ws/live
server.on("upgrade", (req, socket) => {
  if (req.url !== "/ws/live") {
    socket.destroy();
    return;
  }
  const key = req.headers["sec-websocket-key"];
  if (!key) {
    socket.destroy();
    return;
  }

  const acceptKey = crypto
    .createHash("sha1")
    .update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
    .digest("base64");

  socket.write(
    [
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${acceptKey}`,
      "",
      "",
    ].join("\r\n")
  );

  wsClients.add(socket);
  socket.write(
    encodeWsFrame(
      JSON.stringify({ type: "STATE_SNAPSHOT", payload: runtime.getSnapshot() })
    )
  );

  socket.on("close", () => wsClients.delete(socket));
  socket.on("error", () => wsClients.delete(socket));
  socket.on("data", (buf) => {
    // Handle client close opcode (0x8)
    if ((buf[0] & 0x0f) === 0x08) {
      wsClients.delete(socket);
      socket.end();
    }
  });
});

// 1-second simulation loop: only tick & broadcast when vehicles are actively moving
setInterval(() => {
  const hasActiveVehicles = runtime.state.vehicles.some((v) => v.status === "en_route");
  if (!hasActiveVehicles) return;
  runtime.tick();
  broadcastSnapshot();
}, 1000);

// Periodic weather check every 30s
setInterval(() => {
  runtime.bus.publish("WEATHER_TICK", {});
}, 30000);

server.listen(PORT, () => {
  console.log(`AEGIS Swarm Server listening on http://localhost:${PORT}`);
  runtime.bus.publish("WEATHER_TICK", {});
});
