import { haversineDistanceKm } from './haversine';

export interface GpsFix {
  lat: number;
  lng: number;
  sequence: number;
  recordedAtMs: number;
}

export interface GpsValidationResult {
  accepted: boolean;
  reason?: 'STALE_SEQUENCE' | 'STALE_TIMESTAMP' | 'IMPLAUSIBLE_SPEED';
  impliedSpeedKmh?: number;
}

const MAX_PLAUSIBLE_SPEED_KMH = 180;

/**
 * Validates incoming driver GPS fixes against the last accepted fix:
 * rejects out-of-order sequences, stale timestamps, and implausible teleport jumps.
 */
export function validateGpsFix(lastFix: GpsFix | null, nextFix: GpsFix): GpsValidationResult {
  if (!lastFix) {
    return { accepted: true };
  }

  if (nextFix.sequence <= lastFix.sequence) {
    return { accepted: false, reason: 'STALE_SEQUENCE' };
  }

  const dtSeconds = (nextFix.recordedAtMs - lastFix.recordedAtMs) / 1000;
  if (dtSeconds <= 0) {
    return { accepted: false, reason: 'STALE_TIMESTAMP' };
  }

  const distKm = haversineDistanceKm(lastFix.lat, lastFix.lng, nextFix.lat, nextFix.lng);
  const impliedSpeedKmh = (distKm / dtSeconds) * 3600;

  if (impliedSpeedKmh > MAX_PLAUSIBLE_SPEED_KMH) {
    return {
      accepted: false,
      reason: 'IMPLAUSIBLE_SPEED',
      impliedSpeedKmh: Number(impliedSpeedKmh.toFixed(1)),
    };
  }

  return { accepted: true, impliedSpeedKmh: Number(impliedSpeedKmh.toFixed(1)) };
}

/**
 * Simple 1D Kalman filter for smoothing noisy GPS latitude/longitude coordinates.
 * Note: Kalman filtering smooths noise but does NOT replace road-aware map matching.
 */
export class Kalman1D {
  private estimate: number | null = null;
  private errorCovariance = 1;

  constructor(
    private readonly processNoise = 1e-5,
    private readonly measurementNoise = 1e-4,
  ) {}

  filter(measurement: number): number {
    if (this.estimate === null) {
      this.estimate = measurement;
      return measurement;
    }
    const predictedCov = this.errorCovariance + this.processNoise;
    const kalmanGain = predictedCov / (predictedCov + this.measurementNoise);
    this.estimate = this.estimate + kalmanGain * (measurement - this.estimate);
    this.errorCovariance = (1 - kalmanGain) * predictedCov;
    return this.estimate;
  }
}

export class GpsSmoother {
  private latFilter = new Kalman1D();
  private lngFilter = new Kalman1D();

  smooth(lat: number, lng: number): { lat: number; lng: number } {
    return {
      lat: this.latFilter.filter(lat),
      lng: this.lngFilter.filter(lng),
    };
  }
}
