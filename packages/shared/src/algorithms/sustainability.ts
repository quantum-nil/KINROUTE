// Documented baseline emission factor (kg CO2 per liter of petrol)
// Source reference: standard IPCC/DEFRA passenger car petrol factor (~2.31 kg CO2/L)
export const PETROL_CO2_KG_PER_LITER = 2.31;

export interface SustainabilityImpact {
  distanceKm: number;
  occupantsIncludingDriver: number;
  sharedFuelLiters: number;
  soloBaselineFuelLiters: number;
  fuelSavedLiters: number;
  co2SavedKg: number;
  savingsPercent: number;
  methodologyNote: string;
}

/**
 * Estimates fuel & CO2 savings for a shared trip against a single-occupancy baseline.
 * Clearly labeled as a modeled estimate (not direct tailpipe telemetry).
 */
export function estimateSustainabilityImpact(params: {
  distanceKm: number;
  passengersCount: number;
  fuelEfficiencyKmPerL?: number;
}): SustainabilityImpact {
  const distanceKm = Math.max(0, params.distanceKm);
  const passengers = Math.max(0, params.passengersCount);
  const efficiency = Math.max(1, params.fuelEfficiencyKmPerL ?? 15);
  const occupantsIncludingDriver = 1 + passengers;

  const sharedFuelLiters = distanceKm / efficiency;
  const soloBaselineFuelLiters = sharedFuelLiters * Math.max(1, passengers);
  const fuelSavedLiters = Math.max(0, soloBaselineFuelLiters - sharedFuelLiters);
  const co2SavedKg = fuelSavedLiters * PETROL_CO2_KG_PER_LITER;
  const savingsPercent =
    soloBaselineFuelLiters > 0 ? (fuelSavedLiters / soloBaselineFuelLiters) * 100 : 0;

  return {
    distanceKm: Number(distanceKm.toFixed(2)),
    occupantsIncludingDriver,
    sharedFuelLiters: Number(sharedFuelLiters.toFixed(3)),
    soloBaselineFuelLiters: Number(soloBaselineFuelLiters.toFixed(3)),
    fuelSavedLiters: Number(fuelSavedLiters.toFixed(3)),
    co2SavedKg: Number(co2SavedKg.toFixed(3)),
    savingsPercent: Number(savingsPercent.toFixed(1)),
    methodologyNote:
      'Modeled estimate comparing shared vehicle fuel consumption against separate single-occupancy petrol trips at 2.31 kg CO2/L.',
  };
}
