import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { VehicleType } from '@prisma/client';
import { validateGpsFix, GpsSmoother } from '@kinroute/shared';
import { PrismaService } from '../infrastructure/prisma/prisma.service';
import { RedisService } from '../infrastructure/redis/redis.service';

@Injectable()
export class FleetService {
  private readonly smoothers = new Map<string, GpsSmoother>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async getOrCreateDriverProfile(userId: string) {
    let profile = await this.prisma.driverProfile.findUnique({
      where: { userId },
      include: { vehicles: true },
    });
    if (!profile) {
      profile = await this.prisma.driverProfile.create({
        data: { userId, isApproved: false, isOnline: false },
        include: { vehicles: true },
      });
    }
    return profile;
  }

  async addVehicle(
    userId: string,
    input: {
      make: string;
      model: string;
      year: number;
      plateNumber: string;
      color: string;
      vehicleType: VehicleType;
      seatCapacity: number;
      fuelEfficiencyKmPerL: number;
    },
  ) {
    const profile = await this.getOrCreateDriverProfile(userId);
    return this.prisma.vehicle.create({
      data: {
        driverProfileId: profile.id,
        make: input.make,
        model: input.model,
        year: input.year,
        plateNumber: input.plateNumber.toUpperCase(),
        color: input.color,
        vehicleType: input.vehicleType,
        seatCapacity: input.seatCapacity,
        fuelEfficiencyKmPerL: input.fuelEfficiencyKmPerL,
      },
    });
  }

  async listVehicles(userId: string) {
    const profile = await this.getOrCreateDriverProfile(userId);
    return this.prisma.vehicle.findMany({ where: { driverProfileId: profile.id } });
  }

  async setOnlineStatus(userId: string, isOnline: boolean) {
    const profile = await this.getOrCreateDriverProfile(userId);
    if (isOnline && !profile.isApproved) {
      throw new ForbiddenException('Driver profile must be approved by an admin before going online.');
    }
    return this.prisma.driverProfile.update({
      where: { id: profile.id },
      data: { isOnline },
    });
  }

  async updateLocation(
    userId: string,
    input: {
      lat: number;
      lng: number;
      speedKmh?: number;
      headingDeg?: number;
      sequence: number;
      recordedAt: string;
    },
  ) {
    const profile = await this.getOrCreateDriverProfile(userId);
    const recordedAtDate = new Date(input.recordedAt);

    const lastFix =
      profile.currentLat !== null && profile.currentLng !== null && profile.lastLocationAt
        ? {
            lat: profile.currentLat,
            lng: profile.currentLng,
            sequence: profile.lastSequence,
            recordedAtMs: profile.lastLocationAt.getTime(),
          }
        : null;

    const validation = validateGpsFix(lastFix, {
      lat: input.lat,
      lng: input.lng,
      sequence: input.sequence,
      recordedAtMs: recordedAtDate.getTime(),
    });

    if (!validation.accepted) {
      throw new BadRequestException({
        message: `GPS fix rejected: ${validation.reason}`,
        reason: validation.reason,
        impliedSpeedKmh: validation.impliedSpeedKmh,
      });
    }

    let smoother = this.smoothers.get(profile.id);
    if (!smoother) {
      smoother = new GpsSmoother();
      this.smoothers.set(profile.id, smoother);
    }
    const smoothed = smoother.smooth(input.lat, input.lng);

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.driverLocation.create({
        data: {
          driverProfileId: profile.id,
          lat: smoothed.lat,
          lng: smoothed.lng,
          speedKmh: input.speedKmh,
          headingDeg: input.headingDeg,
          sequence: input.sequence,
          recordedAt: recordedAtDate,
        },
      });
      return tx.driverProfile.update({
        where: { id: profile.id },
        data: {
          currentLat: smoothed.lat,
          currentLng: smoothed.lng,
          lastSequence: input.sequence,
          lastLocationAt: recordedAtDate,
        },
      });
    });

    await this.redis.setDriverLocationCache(profile.id, {
      driverProfileId: profile.id,
      lat: smoothed.lat,
      lng: smoothed.lng,
      sequence: input.sequence,
      recordedAt: input.recordedAt,
    });

    return {
      accepted: true,
      raw: { lat: input.lat, lng: input.lng },
      smoothed,
      sequence: input.sequence,
      impliedSpeedKmh: validation.impliedSpeedKmh,
      updatedAt: updated.lastLocationAt,
    };
  }

  async approveDriver(driverProfileId: string, adminId: string, isApproved: boolean) {
    const profile = await this.prisma.driverProfile.findUnique({ where: { id: driverProfileId } });
    if (!profile) throw new NotFoundException('Driver profile not found.');

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.driverProfile.update({
        where: { id: driverProfileId },
        data: { isApproved, ...(isApproved ? {} : { isOnline: false }) },
      });
      await tx.auditLog.create({
        data: {
          actorId: adminId,
          action: isApproved ? 'DRIVER_APPROVED' : 'DRIVER_SUSPENDED',
          entityType: 'DriverProfile',
          entityId: driverProfileId,
        },
      });
      return updated;
    });
  }
}
