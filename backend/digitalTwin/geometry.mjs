/**
 * Geospatial geometry utilities for the Digital Twin.
 * Uses [lat, lng] coordinates and Haversine distances.
 */

const EARTH_RADIUS_KM = 6371;

export function toRad(deg) {
  return (deg * Math.PI) / 180;
}

export function haversineKm(a, b) {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Ray-casting check to determine whether a point lies inside a polygon.
 * @param {{lat: number, lng: number}} point
 * @param {Array<{lat: number, lng: number}>} polygon
 */
export function pointInPolygon(point, polygon) {
  if (!polygon || polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].lng;
    const yi = polygon[i].lat;
    const xj = polygon[j].lng;
    const yj = polygon[j].lat;

    const intersects =
      yi > point.lat !== yj > point.lat &&
      point.lng < ((xj - xi) * (point.lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function orientation(p, q, r) {
  const val =
    (q.lat - p.lat) * (r.lng - q.lng) - (q.lng - p.lng) * (r.lat - q.lat);
  if (Math.abs(val) < 1e-12) return 0;
  return val > 0 ? 1 : 2;
}

function onSegment(p, q, r) {
  return (
    q.lng <= Math.max(p.lng, r.lng) + 1e-12 &&
    q.lng >= Math.min(p.lng, r.lng) - 1e-12 &&
    q.lat <= Math.max(p.lat, r.lat) + 1e-12 &&
    q.lat >= Math.min(p.lat, r.lat) - 1e-12
  );
}

export function segmentsIntersect(p1, p2, q1, q2) {
  const o1 = orientation(p1, p2, q1);
  const o2 = orientation(p1, p2, q2);
  const o3 = orientation(q1, q2, p1);
  const o4 = orientation(q1, q2, p2);

  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && onSegment(p1, q1, p2)) return true;
  if (o2 === 0 && onSegment(p1, q2, p2)) return true;
  if (o3 === 0 && onSegment(q1, p1, q2)) return true;
  if (o4 === 0 && onSegment(q1, p2, q2)) return true;
  return false;
}

/**
 * Checks whether segment a->b enters or crosses a polygon.
 */
export function segmentIntersectsPolygon(a, b, polygon) {
  if (!polygon || polygon.length < 3) return false;
  if (pointInPolygon(a, polygon) || pointInPolygon(b, polygon)) return true;
  const mid = { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 };
  if (pointInPolygon(mid, polygon)) return true;

  for (let i = 0; i < polygon.length; i++) {
    const q1 = polygon[i];
    const q2 = polygon[(i + 1) % polygon.length];
    if (segmentsIntersect(a, b, q1, q2)) return true;
  }
  return false;
}

/**
 * Approximate minimum distance (km) from a point to polygon vertices/edges.
 */
export function pointToPolygonDistanceKm(point, polygon) {
  if (!polygon || polygon.length === 0) return Infinity;
  if (pointInPolygon(point, polygon)) return 0;
  let minKm = Infinity;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    const mid = { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 };
    minKm = Math.min(minKm, haversineKm(point, a), haversineKm(point, mid));
  }
  return minKm;
}

/**
 * Creates a circular approximation polygon (octagonal) around a center coordinate.
 */
export function createCirclePolygon(lat, lng, radiusKm, sides = 10) {
  const poly = [];
  const latDegPerKm = 1 / 111.0;
  const lngDegPerKm = 1 / (111.0 * Math.cos(toRad(lat)));
  for (let i = 0; i < sides; i++) {
    const angle = (2 * Math.PI * i) / sides;
    poly.push({
      lat: Number((lat + Math.sin(angle) * radiusKm * latDegPerKm).toFixed(5)),
      lng: Number((lng + Math.cos(angle) * radiusKm * lngDegPerKm).toFixed(5)),
    });
  }
  return poly;
}
