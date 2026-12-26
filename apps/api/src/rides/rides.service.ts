import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BookingStatus, RideStatus, SeatHoldStatus, UserRole } from '@prisma/client';
import {
  calculateFare,
  canTransitionRide,
  computeAllSegments,
  computeSegmentAvailability,
  estimateSustainabilityImpact,
  haversineDistanceKm,
  RideStatus as SharedRideStatus,
} from '@kinroute/shared';
import { PrismaService } from '../infrastructure/prisma/prisma.service';
import { AuthUser } from '../common/decorators/current-user.decorator';

@Injectable()
export class RidesService {
  constructor(private readonly prisma: PrismaService) {}

  async createRide(
    user: AuthUser,
    input: {
      vehicleId: string;
      originName: string;
      destinationName: string;
      departureTime: string;
      totalCapacity: number;
      baseFarePerKm?: number;
      bookingCutoffMinutes: number;
      organizationId?: string;
      isEnterpriseOnly: boolean;
      stops: Array<{
        name: string;
        lat: number;
        lng: number;
        sequence: number;
        estimatedArrival: string;
        estimatedDeparture: string;
      }>;
    },
  ) {
    const profile = await this.prisma.driverProfile.findUnique({ where: { userId: user.sub } });
    if (!profile) throw new ForbiddenException('Driver profile required to publish a ride.');

    const vehicle = await this.prisma.vehicle.findUnique({ where: { id: input.vehicleId } });
    if (!vehicle || vehicle.driverProfileId !== profile.id) {
      throw new ForbiddenException('Vehicle not found or does not belong to this driver.');
    }
    if (input.totalCapacity > vehicle.seatCapacity) {
      throw new BadRequestException(
        `Ride capacity (${input.totalCapacity}) cannot exceed vehicle seat capacity (${vehicle.seatCapacity}).`,
      );
    }

    const sortedStops = [...input.stops].sort((a, b) => a.sequence - b.sequence);
    for (let i = 0; i < sortedStops.length; i++) {
      if (sortedStops[i].sequence !== i) {
        throw new BadRequestException('Ride stop sequences must be contiguous starting from 0.');
      }
    }

    return this.prisma.ride.create({
      data: {
        driverProfileId: profile.id,
        vehicleId: vehicle.id,
        organizationId: input.organizationId,
        originName: input.originName,
        destinationName: input.destinationName,
        departureTime: new Date(input.departureTime),
        totalCapacity: input.totalCapacity,
        baseFarePerKm: input.baseFarePerKm ?? 10.0,
        bookingCutoffMinutes: input.bookingCutoffMinutes,
        isEnterpriseOnly: input.isEnterpriseOnly,
        status: RideStatus.SCHEDULED,
        stops: {
          create: sortedStops.map((s) => ({
            sequence: s.sequence,
            name: s.name,
            lat: s.lat,
            lng: s.lng,
            estimatedArrival: new Date(s.estimatedArrival),
            estimatedDeparture: new Date(s.estimatedDeparture),
          })),
        },
      },
      include: { stops: { orderBy: { sequence: 'asc' } }, vehicle: true },
    });
  }

  async searchRides(query: {
    origin?: string;
    destination?: string;
    date?: string;
    passengers: number;
    originLat?: number;
    originLng?: number;
    destLat?: number;
    destLng?: number;
    maxDistanceKm: number;
    page: number;
    limit: number;
  }) {
    const now = new Date();
    const where: any = {
      status: { in: [RideStatus.SCHEDULED, RideStatus.DRIVER_ASSIGNED] },
    };

    if (query.date) {
      const start = new Date(`${query.date}T00:00:00.000Z`);
      const end = new Date(`${query.date}T23:59:59.999Z`);
      where.departureTime = { gte: start, lte: end };
    }

    const rides = await this.prisma.ride.findMany({
      where,
      include: {
        stops: { orderBy: { sequence: 'asc' } },
        vehicle: true,
        driver: { include: { user: { select: { fullName: true } } } },
        bookings: {
          where: { status: BookingStatus.CONFIRMED },
          select: { pickupSequence: true, dropoffSequence: true, seats: true },
        },
        seatHolds: {
          where: { status: SeatHoldStatus.ACTIVE, expiresAt: { gt: now } },
          select: { pickupSequence: true, dropoffSequence: true, seats: true },
        },
      },
      orderBy: { departureTime: 'asc' },
    });

    const originNeedle = query.origin?.trim().toLowerCase();
    const destNeedle = query.destination?.trim().toLowerCase();

    const matched: any[] = [];
    for (const ride of rides) {
      const stops = ride.stops;
      if (stops.length < 2) continue;

      let pickupIdx = 0;
      let dropoffIdx = stops.length - 1;

      if (originNeedle || (query.originLat !== undefined && query.originLng !== undefined)) {
        const found = stops.findIndex((s) => {
          const textMatch = originNeedle ? s.name.toLowerCase().includes(originNeedle) : false;
          const geoMatch =
            query.originLat !== undefined && query.originLng !== undefined
              ? haversineDistanceKm(query.originLat, query.originLng, s.lat, s.lng) <= query.maxDistanceKm
              : false;
          return originNeedle ? textMatch || geoMatch : geoMatch;
        });
        if (found === -1) continue;
        pickupIdx = found;
      }

      if (destNeedle || (query.destLat !== undefined && query.destLng !== undefined)) {
        const found = stops.findIndex((s, idx) => {
          if (idx <= pickupIdx) return false;
          const textMatch = destNeedle ? s.name.toLowerCase().includes(destNeedle) : false;
          const geoMatch =
            query.destLat !== undefined && query.destLng !== undefined
              ? haversineDistanceKm(query.destLat, query.destLng, s.lat, s.lng) <= query.maxDistanceKm
              : false;
          return destNeedle ? textMatch || geoMatch : geoMatch;
        });
        if (found === -1) continue;
        dropoffIdx = found;
      }

      if (pickupIdx >= dropoffIdx) continue;

      const availability = computeSegmentAvailability({
        totalCapacity: ride.totalCapacity,
        stopCount: stops.length,
        pickupSequence: pickupIdx,
        dropoffSequence: dropoffIdx,
        confirmedAllocations: ride.bookings,
        activeHoldAllocations: ride.seatHolds,
      });

      if (availability.availableSeats < query.passengers) continue;

      const pickupStop = stops[pickupIdx];
      const dropoffStop = stops[dropoffIdx];
      const estDistKm = Math.max(
        1,
        haversineDistanceKm(pickupStop.lat, pickupStop.lng, dropoffStop.lat, dropoffStop.lng) * 1.25,
      );
      const estMinutes = Math.max(
        5,
        Math.round((dropoffStop.estimatedArrival.getTime() - pickupStop.estimatedDeparture.getTime()) / 60000),
      );
      const fare = calculateFare({
        distanceKm: estDistKm,
        durationMinutes: estMinutes,
        seats: query.passengers,
        policy: { ratePerKm: Number(ride.baseFarePerKm) },
      });
      const sustainability = estimateSustainabilityImpact({
        distanceKm: estDistKm,
        passengersCount: query.passengers,
        fuelEfficiencyKmPerL: ride.vehicle.fuelEfficiencyKmPerL,
      });

      matched.push({
        rideId: ride.id,
        originName: ride.originName,
        destinationName: ride.destinationName,
        departureTime: ride.departureTime,
        status: ride.status,
        isEnterpriseOnly: ride.isEnterpriseOnly,
        driverName: ride.driver.user.fullName,
        vehicle: {
          make: ride.vehicle.make,
          model: ride.vehicle.model,
          type: ride.vehicle.vehicleType,
          plateNumber: ride.vehicle.plateNumber,
        },
        matchedSegment: {
          pickupStop,
          dropoffStop,
          estimatedDistanceKm: Number(estDistKm.toFixed(1)),
          estimatedDurationMinutes: estMinutes,
        },
        availableSeats: availability.availableSeats,
        totalCapacity: ride.totalCapacity,
        fareEstimate: fare,
        sustainabilityEstimate: sustainability,
        stops,
      });
    }

    const total = matched.length;
    const start = (query.page - 1) * query.limit;
    return {
      items: matched.slice(start, start + query.limit),
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  async getRideAvailability(rideId: string, pickupStopId?: string, dropoffStopId?: string) {
    const now = new Date();
    const ride = await this.prisma.ride.findUnique({
      where: { id: rideId },
      include: {
        stops: { orderBy: { sequence: 'asc' } },
        bookings: {
          where: { status: BookingStatus.CONFIRMED },
          select: { pickupSequence: true, dropoffSequence: true, seats: true },
        },
        seatHolds: {
          where: { status: SeatHoldStatus.ACTIVE, expiresAt: { gt: now } },
          select: { pickupSequence: true, dropoffSequence: true, seats: true },
        },
      },
    });
    if (!ride) throw new NotFoundException('Ride not found.');

    const allSegments = computeAllSegments({
      totalCapacity: ride.totalCapacity,
      stopCount: ride.stops.length,
      confirmedAllocations: ride.bookings,
      activeHoldAllocations: ride.seatHolds,
    });

    let requestedJourney = null;
    if (pickupStopId && dropoffStopId) {
      const pStop = ride.stops.find((s) => s.id === pickupStopId);
      const dStop = ride.stops.find((s) => s.id === dropoffStopId);
      if (!pStop || !dStop || pStop.sequence >= dStop.sequence) {
        throw new BadRequestException('Invalid pickup/drop-off stop selection for this ride.');
      }
      requestedJourney = computeSegmentAvailability({
        totalCapacity: ride.totalCapacity,
        stopCount: ride.stops.length,
        pickupSequence: pStop.sequence,
        dropoffSequence: dStop.sequence,
        confirmedAllocations: ride.bookings,
        activeHoldAllocations: ride.seatHolds,
      });
    }

    return {
      rideId: ride.id,
      totalCapacity: ride.totalCapacity,
      status: ride.status,
      stops: ride.stops,
      segments: allSegments.map((seg) => ({
        ...seg,
        fromStop: ride.stops[seg.fromSequence]?.name,
        toStop: ride.stops[seg.toSequence]?.name,
      })),
      requestedJourney,
    };
  }

  async getDriverRides(user: AuthUser) {
    const profile = await this.prisma.driverProfile.findUnique({ where: { userId: user.sub } });
    if (!profile) return [];

    const now = new Date();
    const rides = await this.prisma.ride.findMany({
      where: { driverProfileId: profile.id },
      include: {
        stops: { orderBy: { sequence: 'asc' } },
        vehicle: true,
        bookings: {
          where: { status: BookingStatus.CONFIRMED },
          include: {
            passenger: { select: { id: true, fullName: true, phone: true } },
            pickupStop: { select: { id: true, name: true, sequence: true } },
            dropoffStop: { select: { id: true, name: true, sequence: true } },
          },
        },
        seatHolds: {
          where: { status: SeatHoldStatus.ACTIVE, expiresAt: { gt: now } },
          select: { pickupSequence: true, dropoffSequence: true, seats: true },
        },
      },
      orderBy: { departureTime: 'desc' },
    });

    return rides.map((ride) => ({
      ...ride,
      segmentAvailability: computeAllSegments({
        totalCapacity: ride.totalCapacity,
        stopCount: ride.stops.length,
        confirmedAllocations: ride.bookings,
        activeHoldAllocations: ride.seatHolds,
      }),
    }));
  }

  async updateRideStatus(user: AuthUser, rideId: string, nextStatus: RideStatus) {
    const ride = await this.prisma.ride.findUnique({
      where: { id: rideId },
      include: { driver: true },
    });
    if (!ride) throw new NotFoundException('Ride not found.');
    if (user.role !== UserRole.ADMIN && ride.driver.userId !== user.sub) {
      throw new ForbiddenException('Only the assigned driver or an admin can update ride status.');
    }

    if (!canTransitionRide(ride.status as unknown as SharedRideStatus, nextStatus as unknown as SharedRideStatus)) {
      throw new BadRequestException(`Invalid ride state transition: ${ride.status} -> ${nextStatus}`);
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.ride.update({
        where: { id: rideId },
        data: { status: nextStatus, version: { increment: 1 } },
      });
      await tx.outboxEvent.create({
        data: {
          eventType: `RideStatusChanged:${nextStatus}`,
          aggregateId: rideId,
          payload: { rideId, from: ride.status, to: nextStatus, actorId: user.sub },
        },
      });
      return updated;
    });
  }
}
