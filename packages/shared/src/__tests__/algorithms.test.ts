import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  haversineDistanceKm,
  computeBoundingBox,
  computeSegmentAvailability,
  computeAllSegments,
  isDetourFeasible,
  rankDriverCandidates,
  solveMinCostAssignment,
  calculateFare,
  computeConstrainedSurgeMultiplier,
  computeRepositioningScore,
  validateGpsFix,
  GpsSmoother,
  estimateSustainabilityImpact,
  canTransitionRide,
  RideStatus,
} from '../index';

describe('Haversine & Bounding Box', () => {
  it('returns ~0 km for identical coordinates', () => {
    assert.equal(haversineDistanceKm(22.5726, 88.3639, 22.5726, 88.3639), 0);
  });

  it('computes Kolkata -> Burdwan (~94 km straight-line)', () => {
    const dist = haversineDistanceKm(22.5726, 88.3639, 23.2324, 87.8615);
    assert.ok(dist > 85 && dist < 105, `Expected ~90km, got ${dist}`);
  });

  it('bounding box encloses center point', () => {
    const box = computeBoundingBox(22.5726, 88.3639, 10);
    assert.ok(box.minLat < 22.5726 && box.maxLat > 22.5726);
    assert.ok(box.minLng < 88.3639 && box.maxLng > 88.3639);
  });
});

describe('IRCTC-Style Segment Seat Availability', () => {
  // Kolkata(0) -> Burdwan(1) -> Durgapur(2) with 4 total seats
  it('allows non-overlapping segment reuse on the same seat', () => {
    const availForSecondLeg = computeSegmentAvailability({
      totalCapacity: 4,
      stopCount: 3,
      pickupSequence: 1,
      dropoffSequence: 2,
      confirmedAllocations: [{ pickupSequence: 0, dropoffSequence: 1, seats: 4 }],
      activeHoldAllocations: [],
    });
    assert.equal(availForSecondLeg.availableSeats, 4);
  });

  it('uses min free capacity across multi-segment journey', () => {
    const result = computeSegmentAvailability({
      totalCapacity: 4,
      stopCount: 3,
      pickupSequence: 0,
      dropoffSequence: 2,
      confirmedAllocations: [
        { pickupSequence: 0, dropoffSequence: 1, seats: 1 },
        { pickupSequence: 1, dropoffSequence: 2, seats: 3 },
      ],
      activeHoldAllocations: [],
    });
    assert.equal(result.availableSeats, 1);
    assert.equal(result.segments[0].freeCapacity, 3);
    assert.equal(result.segments[1].freeCapacity, 1);
  });

  it('subtracts active holds from free capacity', () => {
    const result = computeSegmentAvailability({
      totalCapacity: 4,
      stopCount: 3,
      pickupSequence: 0,
      dropoffSequence: 1,
      confirmedAllocations: [{ pickupSequence: 0, dropoffSequence: 2, seats: 2 }],
      activeHoldAllocations: [{ pickupSequence: 0, dropoffSequence: 1, seats: 1 }],
    });
    assert.equal(result.availableSeats, 1);
  });

  it('rejects invalid stop sequences', () => {
    assert.throws(() =>
      computeSegmentAvailability({
        totalCapacity: 4,
        stopCount: 3,
        pickupSequence: 2,
        dropoffSequence: 1,
        confirmedAllocations: [],
        activeHoldAllocations: [],
      }),
    );
  });

  it('computeAllSegments returns segment summary for driver dashboard', () => {
    const segs = computeAllSegments({
      totalCapacity: 4,
      stopCount: 3,
      confirmedAllocations: [{ pickupSequence: 0, dropoffSequence: 1, seats: 2 }],
      activeHoldAllocations: [{ pickupSequence: 1, dropoffSequence: 2, seats: 1 }],
    });
    assert.equal(segs.length, 2);
    assert.equal(segs[0].confirmedOccupied, 2);
    assert.equal(segs[1].activeHeld, 1);
  });

  it('validates detour feasibility', () => {
    const ok = isDetourFeasible({ baseRouteKm: 20, detourRouteKm: 23, maxDetourKm: 5, maxDetourRatio: 0.25 });
    assert.equal(ok.feasible, true);
    const bad = isDetourFeasible({ baseRouteKm: 20, detourRouteKm: 28, maxDetourKm: 5, maxDetourRatio: 0.25 });
    assert.equal(bad.feasible, false);
  });
});

describe('Matching & Hungarian Bipartite Assignment', () => {
  it('ranks candidates with normalized higher-is-better scores', () => {
    const ranked = rankDriverCandidates([
      { driverId: 'slow', etaMinutes: 15, distanceKm: 6, suitabilityScore: 0.9, reliabilityScore: 0.9 },
      { driverId: 'fast', etaMinutes: 3, distanceKm: 1.2, suitabilityScore: 1.0, reliabilityScore: 0.95 },
    ]);
    assert.equal(ranked[0].driverId, 'fast');
    assert.ok(ranked[0].score > ranked[1].score);
  });

  it('solves optimal minimum-cost assignment via Hungarian algorithm', () => {
    // Classic matrix where greedy picks sub-optimal (0,0)=1, (1,1)=100 => 101
    // Optimal is (0,1)=2, (1,0)=3 => 5
    const assignment = solveMinCostAssignment([
      [1, 2],
      [3, 100],
    ]);
    assert.deepEqual(assignment, [
      [0, 1],
      [1, 0],
    ]);
  });
});

describe('Fare, Constrained Surge & Repositioning', () => {
  it('caps surge multiplier strictly and applies smoothing', () => {
    const surge = computeConstrainedSurgeMultiplier({
      rideRequests: 100,
      availableDrivers: 2,
      previousMultiplier: 1.0,
      smoothingAlpha: 0.5,
      maxMultiplier: 1.8,
    });
    assert.equal(surge.rawMultiplier, 1.8);
    assert.equal(surge.multiplier, 1.4);
  });

  it('calculates base fare separated from surge multiplier', () => {
    const fare = calculateFare({
      distanceKm: 10,
      durationMinutes: 20,
      surgeMultiplier: 1.2,
      tolls: 5,
      discount: 10,
    });
    // raw = 30 + 100 + 30 = 160; *1.2 = 192; + 10 fee + 5 toll - 10 discount = 197
    assert.equal(fare.rawSubtotal, 160);
    assert.equal(fare.totalFare, 197);
  });

  it('computes repositioning score', () => {
    const score = computeRepositioningScore({
      forecastDemand: 20,
      expectedSupply: 5,
      emptyDrivingCostKm: 4,
    });
    assert.equal(score, 12.6);
  });
});

describe('GPS Filtering & Kalman Smoothing', () => {
  it('rejects out-of-order sequences and implausible jumps', () => {
    const base = { lat: 22.5726, lng: 88.3639, sequence: 10, recordedAtMs: 10000 };
    assert.equal(
      validateGpsFix(base, { ...base, sequence: 9, recordedAtMs: 12000 }).reason,
      'STALE_SEQUENCE',
    );
    assert.equal(
      validateGpsFix(base, { lat: 23.5, lng: 88.3639, sequence: 11, recordedAtMs: 15000 }).reason,
      'IMPLAUSIBLE_SPEED',
    );
    assert.equal(
      validateGpsFix(base, { lat: 22.5727, lng: 88.364, sequence: 11, recordedAtMs: 15000 }).accepted,
      true,
    );
  });

  it('smooths noisy coordinates with Kalman filter', () => {
    const smoother = new GpsSmoother();
    const p1 = smoother.smooth(22.5726, 88.3639);
    const p2 = smoother.smooth(22.58, 88.37);
    assert.ok(p2.lat > p1.lat && p2.lat < 22.58);
  });
});

describe('Sustainability & Ride FSM', () => {
  it('estimates positive fuel & CO2 savings for shared trip', () => {
    const impact = estimateSustainabilityImpact({
      distanceKm: 30,
      passengersCount: 3,
      fuelEfficiencyKmPerL: 15,
    });
    assert.equal(impact.sharedFuelLiters, 2);
    assert.equal(impact.soloBaselineFuelLiters, 6);
    assert.equal(impact.fuelSavedLiters, 4);
    assert.ok(impact.co2SavedKg > 9);
  });

  it('enforces valid ride FSM transitions', () => {
    assert.equal(canTransitionRide(RideStatus.COMPLETED, RideStatus.IN_PROGRESS), false);
    assert.equal(canTransitionRide(RideStatus.DRIVER_ASSIGNED, RideStatus.IN_PROGRESS), true);
  });
});
