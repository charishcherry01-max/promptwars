import { createCirclePolygon } from "../digitalTwin/geometry.mjs";
import { fetchLiveWeather } from "../digitalTwin/weatherService.mjs";

export function registerHazardAgent(state, bus) {
  let prePositionTriggered = false;

  bus.on("WEATHER_TICK", async () => {
    const weather = await fetchLiveWeather(state.center?.lat, state.center?.lng);
    state.weather = weather;

    if (
      state.prePositioningEnabled &&
      !prePositionTriggered &&
      weather.rainfallMmHr >= 38
    ) {
      prePositionTriggered = true;
      bus.logAgent({
        https://promptwars-8ye1.onrender.com/
          agent: "HazardAgent",
        level: "warn",
        eventType: "PREPOSITION_RECOMMENDED",
        message: `Heavy rainfall (${weather.rainfallMmHr} mm/h) detected via ${weather.source}. Recommending anticipatory pre-positioning from low-lying South Co-op before river swells.`,
      });
      bus.publish("PREPOSITION_RECOMMENDED", { weather });
    }
  });

  bus.on("HAZARD_REPORTED", (report) => {
    const trustScore = Number(report.trustScore ?? 0.85);
    const isVerified = trustScore >= 0.65 || report.official === true;

    const polygon =
      report.polygon ||
      (report.lat && report.lng
        ? createCirclePolygon(report.lat, report.lng, report.radiusKm || 0.75)
        : []);

    // Check if an unverified citizen report corroborates an existing pending report nearby
    if (!isVerified) {
      const existingPending = state.hazards.find(
        (h) => !h.verified && h.type === report.type
      );
      if (existingPending) {
        existingPending.verified = true;
        existingPending.corroborations += 1;
        bus.logAgent({
          agent: "HazardAgent",
          level: "warn",
          eventType: "HAZARD_VERIFIED",
          message: `Crowdsourced report corroborated (${existingPending.corroborations} sources). Activating hazard "${existingPending.label}" in routing graph.`,
        });
        bus.publish("HAZARD_UPDATED", { hazard: existingPending });
        return;
      }

      const pendingHazard = {
        id: `HAZ-${Date.now().toString().slice(-5)}`,
        type: report.type || "flood",
        label: report.label || "Unverified Citizen Report",
        severity: Number(report.severity ?? 0.8),
        polygon,
        targetEdgeIds: report.targetEdgeIds || [],
        verified: false,
        active: true,
        trustScore,
        corroborations: 1,
        createdAt: new Date().toISOString(),
      };
      state.hazards.push(pendingHazard);

      bus.logAgent({
        agent: "HazardAgent",
        level: "info",
        eventType: "HAZARD_PENDING_TRUST",
        message: `Low-trust citizen report "${pendingHazard.label}" (trust ${(trustScore * 100).toFixed(0)}%) held for corroboration before blocking routes.`,
      });
      return;
    }

    const hazard = {
      id: `HAZ-${Date.now().toString().slice(-5)}`,
      type: report.type || "flood",
      label: report.label || "Active Hazard Zone",
      severity: Number(report.severity ?? 0.85),
      polygon,
      targetEdgeIds: report.targetEdgeIds || [],
      verified: true,
      active: true,
      trustScore,
      corroborations: 1,
      createdAt: new Date().toISOString(),
    };
    state.hazards.push(hazard);

    bus.logAgent({
      agent: "HazardAgent",
      level: "error",
      eventType: "HAZARD_UPDATED",
      message: `Verified ${hazard.type.toUpperCase()} hazard "${hazard.label}" (severity ${Math.round(
        hazard.severity * 100
      )}%). Broadcasting graph update to RoutingAgent.`,
      metadata: { hazardId: hazard.id },
    });

    bus.publish("HAZARD_UPDATED", { hazard });
  });
}
