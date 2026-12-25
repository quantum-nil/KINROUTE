export const EARTH_RADIUS_KM = 6371;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/**
 * Great-circle straight-line distance (km) using the Haversine formula:
 * a = sin^2(dLat/2) + cos(lat1)*cos(lat2)*sin^2(dLng/2)
 * d = 2 * R * arcsin(sqrt(a))
 *
 * NOTE: Straight-line distance ignores roads, rivers, one-way streets, and traffic.
 * Use ONLY as an inexpensive spatial pre-filter, never as final pickup ETA.
 */
export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const phi1 = toRadians(lat1);
  const phi2 = toRadians(lat2);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);

  const a = sinDLat * sinDLat + Math.cos(phi1) * Math.cos(phi2) * sinDLng * sinDLng;
  const clamped = Math.min(1, Math.max(0, a));
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(clamped));
}

export interface BoundingBox {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

/**
 * Computes an approximate lat/lng bounding box around a center point for fast index pre-filtering.
 */
export function computeBoundingBox(lat: number, lng: number, radiusKm: number): BoundingBox {
  const deltaLat = (radiusKm / EARTH_RADIUS_KM) * (180 / Math.PI);
  const cosLat = Math.max(0.01, Math.cos(toRadians(lat)));
  const deltaLng = (radiusKm / (EARTH_RADIUS_KM * cosLat)) * (180 / Math.PI);

  return {
    minLat: Math.max(-90, lat - deltaLat),
    maxLat: Math.min(90, lat + deltaLat),
    minLng: Math.max(-180, lng - deltaLng),
    maxLng: Math.min(180, lng + deltaLng),
  };
}
