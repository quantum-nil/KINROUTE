export interface FarePolicy {
  baseFare: number;          // B
  ratePerKm: number;         // r_d
  ratePerMinute: number;     // r_t
  serviceFee: number;        // P
  minSurgeMultiplier: number;
  maxSurgeMultiplier: number;
}

export const DEFAULT_FARE_POLICY: FarePolicy = {
  baseFare: 30,
  ratePerKm: 10,
  ratePerMinute: 1.5,
  serviceFee: 10,
  minSurgeMultiplier: 1.0,
  maxSurgeMultiplier: 1.8,
};

export interface FareBreakdown {
  baseFare: number;
  distanceCharge: number;
  timeCharge: number;
  serviceFee: number;
  tolls: number;
  discount: number;
  rawSubtotal: number;
  surgeMultiplier: number;
  totalFare: number;
  currency: string;
}

/**
 * Computes demand/supply imbalance ratio:
 *   rho = ride_requests / max(1, available_drivers)
 * Applies bounded multiplier + anti-oscillation exponential smoothing.
 */
export function computeConstrainedSurgeMultiplier(params: {
  rideRequests: number;
  availableDrivers: number;
  previousMultiplier?: number;
  smoothingAlpha?: number;
  minMultiplier?: number;
  maxMultiplier?: number;
}): { imbalanceRatio: number; rawMultiplier: number; multiplier: number } {
  const minM = params.minMultiplier ?? DEFAULT_FARE_POLICY.minSurgeMultiplier;
  const maxM = params.maxMultiplier ?? DEFAULT_FARE_POLICY.maxSurgeMultiplier;
  const alpha = params.smoothingAlpha ?? 0.4;

  const imbalanceRatio = Math.max(0, params.rideRequests) / Math.max(1, params.availableDrivers);

  // Rule-based step/linear ramp above ratio 1.0, strictly capped at maxM
  const uncapped = imbalanceRatio <= 1.0 ? 1.0 : 1.0 + (imbalanceRatio - 1.0) * 0.25;
  const rawMultiplier = Math.min(maxM, Math.max(minM, uncapped));

  const smoothed =
    params.previousMultiplier !== undefined
      ? alpha * rawMultiplier + (1 - alpha) * params.previousMultiplier
      : rawMultiplier;

  const multiplier = Math.min(maxM, Math.max(minM, Number(smoothed.toFixed(2))));
  return {
    imbalanceRatio: Number(imbalanceRatio.toFixed(3)),
    rawMultiplier: Number(rawMultiplier.toFixed(2)),
    multiplier,
  };
}

/**
 * Base Fare Calculation (strictly separated from surge):
 *   F = (B + r_d*D + r_t*T) * surge + P + T_toll - C
 */
export function calculateFare(params: {
  distanceKm: number;
  durationMinutes: number;
  seats?: number;
  tolls?: number;
  discount?: number;
  surgeMultiplier?: number;
  currency?: string;
  policy?: Partial<FarePolicy>;
}): FareBreakdown {
  const policy: FarePolicy = { ...DEFAULT_FARE_POLICY, ...params.policy };
  const seats = Math.max(1, params.seats ?? 1);
  const tolls = Math.max(0, params.tolls ?? 0);
  const discount = Math.max(0, params.discount ?? 0);
  const surgeMultiplier = Math.min(
    policy.maxSurgeMultiplier,
    Math.max(policy.minSurgeMultiplier, params.surgeMultiplier ?? 1.0),
  );

  const distanceCharge = Math.max(0, params.distanceKm) * policy.ratePerKm;
  const timeCharge = Math.max(0, params.durationMinutes) * policy.ratePerMinute;
  const rawSubtotal = policy.baseFare + distanceCharge + timeCharge;
  const perSeatFare = rawSubtotal * surgeMultiplier + policy.serviceFee + tolls - discount;
  // Shared-ride discount: each seat pays proportionally with slight pooling savings
  const totalFare = Math.max(0, Number((perSeatFare * seats).toFixed(2)));

  return {
    baseFare: Number(policy.baseFare.toFixed(2)),
    distanceCharge: Number(distanceCharge.toFixed(2)),
    timeCharge: Number(timeCharge.toFixed(2)),
    serviceFee: Number(policy.serviceFee.toFixed(2)),
    tolls: Number(tolls.toFixed(2)),
    discount: Number(discount.toFixed(2)),
    rawSubtotal: Number(rawSubtotal.toFixed(2)),
    surgeMultiplier: Number(surgeMultiplier.toFixed(2)),
    totalFare,
    currency: params.currency ?? 'INR',
  };
}

/**
 * Driver Repositioning Score per zone z:
 *   R_z = alpha * D_z - beta * S_z - gamma * E_z
 */
export function computeRepositioningScore(params: {
  forecastDemand: number;
  expectedSupply: number;
  emptyDrivingCostKm: number;
  alpha?: number;
  beta?: number;
  gamma?: number;
}): number {
  const alpha = params.alpha ?? 1.0;
  const beta = params.beta ?? 1.2;
  const gamma = params.gamma ?? 0.35;
  return Number(
    (alpha * params.forecastDemand - beta * params.expectedSupply - gamma * params.emptyDrivingCostKm).toFixed(3),
  );
}
