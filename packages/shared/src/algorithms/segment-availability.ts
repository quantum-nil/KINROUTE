export interface SegmentAllocation {
  pickupSequence: number;
  dropoffSequence: number;
  seats: number;
}

export interface SegmentAvailabilityResult {
  segmentIndex: number;
  fromSequence: number;
  toSequence: number;
  totalCapacity: number;
  confirmedOccupied: number;
  activeHeld: number;
  freeCapacity: number;
}

export interface JourneyAvailability {
  totalCapacity: number;
  pickupSequence: number;
  dropoffSequence: number;
  availableSeats: number;
  segments: SegmentAvailabilityResult[];
}

/**
 * IRCTC-style segment-based seat availability engine.
 *
 * A ride with ordered stops 0, 1, ..., n has n consecutive segments:
 *   segment i connects stop i -> stop (i + 1).
 * A reservation from pickup p to drop-off d (p < d) occupies every segment i where p <= i < d.
 *
 * Free capacity on segment i:
 *   Free_i = TotalCapacity_i - ConfirmedOccupied_i - ActiveHeld_i
 *
 * Available seats for journey (p -> d):
 *   Available = min_{p <= i < d} Free_i
 */
export function computeSegmentAvailability(params: {
  totalCapacity: number;
  stopCount: number;
  pickupSequence: number;
  dropoffSequence: number;
  confirmedAllocations: SegmentAllocation[];
  activeHoldAllocations: SegmentAllocation[];
}): JourneyAvailability {
  const {
    totalCapacity,
    stopCount,
    pickupSequence,
    dropoffSequence,
    confirmedAllocations,
    activeHoldAllocations,
  } = params;

  if (stopCount < 2) {
    throw new Error('Ride must have at least 2 stops.');
  }
  if (pickupSequence < 0 || dropoffSequence >= stopCount || pickupSequence >= dropoffSequence) {
    throw new Error(`Invalid stop sequence range [${pickupSequence}, ${dropoffSequence}) for ${stopCount} stops.`);
  }
  if (totalCapacity < 0) {
    throw new Error('Total capacity cannot be negative.');
  }

  const segments: SegmentAvailabilityResult[] = [];
  let minFree = totalCapacity;

  for (let i = pickupSequence; i < dropoffSequence; i++) {
    let confirmedOccupied = 0;
    for (const alloc of confirmedAllocations) {
      if (alloc.pickupSequence <= i && i < alloc.dropoffSequence) {
        confirmedOccupied += alloc.seats;
      }
    }

    let activeHeld = 0;
    for (const alloc of activeHoldAllocations) {
      if (alloc.pickupSequence <= i && i < alloc.dropoffSequence) {
        activeHeld += alloc.seats;
      }
    }

    const freeCapacity = Math.max(0, totalCapacity - confirmedOccupied - activeHeld);
    if (freeCapacity < minFree) {
      minFree = freeCapacity;
    }

    segments.push({
      segmentIndex: i,
      fromSequence: i,
      toSequence: i + 1,
      totalCapacity,
      confirmedOccupied,
      activeHeld,
      freeCapacity,
    });
  }

  return {
    totalCapacity,
    pickupSequence,
    dropoffSequence,
    availableSeats: minFree,
    segments,
  };
}

/**
 * Computes full-route segment-by-segment occupancy (e.g., for Driver Dashboard display).
 */
export function computeAllSegments(params: {
  totalCapacity: number;
  stopCount: number;
  confirmedAllocations: SegmentAllocation[];
  activeHoldAllocations: SegmentAllocation[];
}): SegmentAvailabilityResult[] {
  if (params.stopCount < 2) return [];
  return computeSegmentAvailability({
    ...params,
    pickupSequence: 0,
    dropoffSequence: params.stopCount - 1,
  }).segments;
}

/**
 * Checks whether a new passenger request can be inserted onto an existing route
 * without exceeding the maximum detour distance or violating segment capacity.
 */
export function isDetourFeasible(params: {
  baseRouteKm: number;
  detourRouteKm: number;
  maxDetourKm: number;
  maxDetourRatio: number;
}): { feasible: boolean; extraKm: number; ratio: number } {
  const extraKm = Math.max(0, params.detourRouteKm - params.baseRouteKm);
  const ratio = params.baseRouteKm > 0 ? extraKm / params.baseRouteKm : 0;
  return {
    feasible: extraKm <= params.maxDetourKm && ratio <= params.maxDetourRatio,
    extraKm: Number(extraKm.toFixed(3)),
    ratio: Number(ratio.toFixed(4)),
  };
}
