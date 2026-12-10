import { ITEM_CATALOG } from "../models.mjs";
import { generateStructuredJSON } from "./llmClient.mjs";

const ITEM_ALIASES = [
  { key: "insulin", patterns: ["insulin", "cold", "diabetes", "vial"] },
  { key: "water", patterns: ["water", "drinking", "hydration"] },
  { key: "water_tablets", patterns: ["tablet", "purification"] },
  { key: "medkits", patterns: ["medkit", "trauma", "medical", "bandage", "first aid", "blood"] },
  { key: "food", patterns: ["food", "mre", "ration", "meal"] },
  { key: "generators", patterns: ["generator", "power", "electricity", "diesel"] },
  { key: "blankets", patterns: ["blanket", "thermal", "warm"] },
];

/**
 * Deterministic fallback parser supporting both natural language and coded SMS:
 * e.g. "SOS#SHELTER:shelter-clinic#INSULIN:20#WATER:120"
 */
export function parseSosLocally(rawText, shelters) {
  const text = String(rawText || "").trim();
  const lower = text.toLowerCase();

  // 1. Check coded SMS format
  if (text.toUpperCase().startsWith("SOS#")) {
    const tokens = text.split("#").slice(1);
    let targetShelterId = shelters[1]?.id || shelters[0]?.id;
    const items = {};
    for (const token of tokens) {
      const [kRaw, vRaw] = token.split(":");
      if (!kRaw || !vRaw) continue;
      const k = kRaw.trim().toLowerCase();
      if (k === "shelter" || k === "loc") {
        const match = shelters.find(
          (s) => s.id.toLowerCase() === vRaw.trim().toLowerCase() || s.name.toLowerCase().includes(vRaw.trim().toLowerCase())
        );
        if (match) targetShelterId = match.id;
      } else if (ITEM_CATALOG[k]) {
        items[k] = Math.max(1, Number.parseInt(vRaw, 10) || 10);
      }
    }
    if (Object.keys(items).length === 0) items.water = 100;
    const coldChain = Boolean(items.insulin);
    return {
      targetShelterId,
      items,
      urgency: coldChain ? "critical" : "high",
      coldChain,
      expiryMinutes: coldChain ? 45 : 180,
      channel: "offline-sms-gateway",
      summary: "Parsed coded offline SMS emergency beacon",
    };
  }

  // 2. Natural-language resolution
  let targetShelter = shelters.find((s) => {
    const parts = s.name.toLowerCase().split(" ");
    return parts.some((p) => p.length > 3 && lower.includes(p)) || lower.includes(s.id.toLowerCase());
  });
  if (!targetShelter) {
    if (lower.includes("delta") || lower.includes("east")) {
      targetShelter = shelters.find((s) => s.id === "shelter-delta");
    } else if (lower.includes("north") || lower.includes("highland")) {
      targetShelter = shelters.find((s) => s.id === "shelter-north");
    } else {
      targetShelter = shelters.find((s) => s.id === "shelter-clinic") || shelters[0];
    }
  }

  const items = {};
  for (const { key, patterns } of ITEM_ALIASES) {
    for (const pat of patterns) {
      if (lower.includes(pat)) {
        const qtyRegex = new RegExp(`(\\d+)\\s*(?:l|liters|units|vials|packs|kits|of)?\\s*${pat}`, "i");
        const m = text.match(qtyRegex);
        const defaultQty = key === "generators" ? 1 : key === "insulin" ? 20 : key === "water" ? 150 : 40;
        items[key] = m ? Math.max(1, Number.parseInt(m[1], 10)) : defaultQty;
        break;
      }
    }
  }

  if (Object.keys(items).length === 0) {
    items.water = 120;
    items.medkits = 20;
  }

  const coldChain = Boolean(items.insulin);
  const isCritical =
    coldChain ||
    lower.includes("asap") ||
    lower.includes("critical") ||
    lower.includes("urgent") ||
    lower.includes("icu") ||
    lower.includes("flooded");

  return {
    targetShelterId: targetShelter.id,
    items,
    urgency: isCritical ? "critical" : "high",
    coldChain,
    expiryMinutes: coldChain ? 45 : isCritical ? 120 : 240,
    channel: "web-sos-intake",
    summary: `Triaged ${Object.keys(items).join(", ")} for ${targetShelter.name}`,
  };
}

export function registerTriageAgent(state, bus) {
  bus.on("RAW_SOS_RECEIVED", async ({ rawText, targetShelterId }) => {
    const shelterSummary = state.shelters.map((s) => `${s.id} (${s.name})`).join(", ");

    const { provider, data } = await generateStructuredJSON({
      systemPrompt: `You are an Emergency Relief Triage AI. Convert raw disaster SOS messages into JSON with keys: targetShelterId (one of: ${shelterSummary}), items (object using keys: water, water_tablets, insulin, medkits, food, generators, blankets with integer quantities), urgency ("critical"|"high"|"medium"), coldChain (boolean), expiryMinutes (integer), summary (string).`,
      userPrompt: rawText,
      fallbackFn: () => parseSosLocally(rawText, state.shelters),
    });

    const resolvedShelterId = targetShelterId || data.targetShelterId || state.shelters[0].id;
    const shelter = state.shelters.find((s) => s.id === resolvedShelterId) || state.shelters[0];
    const items = data.items && Object.keys(data.items).length > 0 ? data.items : { water: 100 };
    const coldChain = Boolean(data.coldChain || items.insulin);

    const sos = {
      id: `SOS-${Date.now().toString().slice(-5)}`,
      rawText,
      targetShelterId: shelter.id,
      targetShelterName: shelter.name,
      targetNodeId: shelter.nodeId,
      items,
      urgency: data.urgency || (coldChain ? "critical" : "high"),
      coldChain,
      expiryMinutes: Number(data.expiryMinutes || (coldChain ? 45 : 180)),
      createdAt: new Date().toISOString(),
      status: "triaged",
    };

    state.sosQueue.unshift(sos);

    bus.logAgent({
      agent: "TriageAgent",
      level: sos.urgency === "critical" ? "warn" : "info",
      eventType: "TRIAGED_DEMAND",
      message: `[${provider}] Triaged ${sos.id} (${sos.urgency.toUpperCase()}) for ${shelter.name}: ${Object.entries(items)
        .map(([k, v]) => `${v} ${k}`)
        .join(", ")}${coldChain ? " [COLD-CHAIN TTE: " + sos.expiryMinutes + "m]" : ""}`,
      metadata: { sosId: sos.id, urgency: sos.urgency },
    });

    bus.publish("TRIAGED_DEMAND", { sos });
  });
}
