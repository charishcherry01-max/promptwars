/**
 * Weather monitoring service.
 * Fetches live Open-Meteo conditions when online and merges with simulated disaster telemetry.
 */

export async function fetchLiveWeather(lat = 12.9716, lng = 77.5946) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=precipitation,rain,wind_speed_10m,weather_code&forecast_days=1`;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timeout);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const cur = data.current || {};
    return {
      source: "open-meteo-live",
      rainfallMmHr: Number(cur.rain ?? cur.precipitation ?? 0),
      windKmh: Number(cur.wind_speed_10m ?? 12),
      weatherCode: cur.weather_code ?? 0,
      fetchedAt: new Date().toISOString(),
    };
  } catch {
    return {
      source: "simulated-telemetry",
      rainfallMmHr: 42.5,
      windKmh: 54.0,
      weatherCode: 95,
      fetchedAt: new Date().toISOString(),
    };
  }
}
