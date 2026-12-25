import { Controller, Get, Query } from '@nestjs/common';
import {
  calculateFare,
  computeConstrainedSurgeMultiplier,
  estimateSustainabilityImpact,
} from '@kinroute/shared';

@Controller('pricing')
export class PricingController {
  @Get('estimate')
  estimate(
    @Query('distanceKm') distanceKm: string,
    @Query('durationMinutes') durationMinutes: string,
    @Query('seats') seats?: string,
    @Query('requests') requests?: string,
    @Query('availableDrivers') availableDrivers?: string,
  ) {
    const dist = Math.max(0.5, Number(distanceKm) || 5);
    const mins = Math.max(1, Number(durationMinutes) || Math.round(dist * 2.5));
    const seatCount = Math.max(1, Number(seats) || 1);

    const surge = computeConstrainedSurgeMultiplier({
      rideRequests: Number(requests) || 1,
      availableDrivers: Number(availableDrivers) || 1,
      maxMultiplier: Number(process.env.MAX_SURGE_MULTIPLIER || 1.8),
      minMultiplier: Number(process.env.MIN_SURGE_MULTIPLIER || 1.0),
    });

    const fare = calculateFare({
      distanceKm: dist,
      durationMinutes: mins,
      seats: seatCount,
      surgeMultiplier: surge.multiplier,
      currency: process.env.DEFAULT_CURRENCY || 'INR',
      policy: {
        baseFare: Number(process.env.BASE_FARE_AMOUNT || 30),
        ratePerKm: Number(process.env.RATE_PER_KM || 10),
        ratePerMinute: Number(process.env.RATE_PER_MINUTE || 1.5),
        serviceFee: Number(process.env.SERVICE_FEE_FLAT || 10),
      },
    });

    const sustainability = estimateSustainabilityImpact({
      distanceKm: dist,
      passengersCount: seatCount,
    });

    return { surge, fare, sustainability };
  }
}
