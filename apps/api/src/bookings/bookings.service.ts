import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import {
  BookingStatus,
  LedgerEntryType,
  PaymentStatus,
  SeatHoldStatus,
  UserRole,
} from '@prisma/client';
import {
  calculateFare,
  computeSegmentAvailability,
  haversineDistanceKm,
} from '@kinroute/shared';
import { PrismaService } from '../infrastructure/prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { generateBookingReference, generateOpaqueToken } from '../common/utils/crypto';
import { isProduction } from '../common/config/env';
import { splitCommission, toDecimal } from '../common/utils/money';

const PLATFORM_COMMISSION_RATE = 0.2; // 20% platform revenue, 80% driver payable
const DEFAULT_HOLD_CLEANUP_INTERVAL_MS = 60_000;

@Injectable()
export class BookingsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BookingsService.name);
  private holdCleanupTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly realtime?: RealtimeGateway,
  ) {}

  onModuleInit() {
    const intervalMs = Math.max(
      1_000,
      Number(process.env.HOLD_CLEANUP_INTERVAL_MS || DEFAULT_HOLD_CLEANUP_INTERVAL_MS),
    );
    this.holdCleanupTimer = setInterval(() => {
      void this.expireStaleHolds().catch((err) => {
        this.logger.warn(`Expired-hold cleanup failed: ${(err as Error).message}`);
      });
    }, intervalMs);
    this.holdCleanupTimer.unref?.();
    this.logger.log(`Scheduled expired-hold cleanup every ${intervalMs}ms.`);
  }

  onModuleDestroy() {
    if (this.holdCleanupTimer) {
      clearInterval(this.holdCleanupTimer);
      this.holdCleanupTimer = null;
    }
  }

  /**
   * Concurrency-safe IRCTC-style seat hold creation.
   * Serializes competing requests on the same ride using PostgreSQL FOR UPDATE
   * row locking on the parent Ride record before re-evaluating all segment capacities.
   */
  async createSeatHold(
    user: AuthUser,
    input: {
      rideId: string;
      pickupStopId: string;
      dropoffStopId: string;
      seats: number;
      idempotencyKey?: string;
    },
  ) {
    if (input.idempotencyKey) {
      const existing = await this.prisma.seatHold.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
        include: { pickupStop: true, dropoffStop: true },
      });
      if (existing) {
        if (existing.passengerId !== user.sub) {
          throw new ForbiddenException('Idempotency key belongs to another user.');
        }
        return existing;
      }
    }

    const holdTtlSeconds = Number(process.env.SEAT_HOLD_TTL_SECONDS || 300);

    const result = await this.prisma.$transaction(async (tx) => {
      // 1. Acquire strict row-level lock on parent Ride inventory row
      const lockedRide = await this.prisma.lockRideForUpdate(tx, input.rideId);
      if (!lockedRide) {
        throw new NotFoundException('Ride not found.');
      }

      const now = new Date();
      const ride = await tx.ride.findUnique({
        where: { id: input.rideId },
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

      const pickupStop = ride.stops.find((s) => s.id === input.pickupStopId);
      const dropoffStop = ride.stops.find((s) => s.id === input.dropoffStopId);
      if (!pickupStop || !dropoffStop || pickupStop.sequence >= dropoffStop.sequence) {
        throw new BadRequestException('Pickup stop must precede drop-off stop on the same ride.');
      }

      // 2. Revalidate segment-by-segment availability under the lock
      const availability = computeSegmentAvailability({
        totalCapacity: ride.totalCapacity,
        stopCount: ride.stops.length,
        pickupSequence: pickupStop.sequence,
        dropoffSequence: dropoffStop.sequence,
        confirmedAllocations: ride.bookings,
        activeHoldAllocations: ride.seatHolds,
      });

      if (availability.availableSeats < input.seats) {
        throw new ConflictException({
          message: `Insufficient seats on requested segment. Available: ${availability.availableSeats}, requested: ${input.seats}.`,
          availableSeats: availability.availableSeats,
        });
      }

      // 3. Snapshot immutable fare inside the hold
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
        seats: input.seats,
        policy: { ratePerKm: Number(ride.baseFarePerKm) },
      });

      const expiresAt = new Date(now.getTime() + holdTtlSeconds * 1000);
      const hold = await tx.seatHold.create({
        data: {
          rideId: ride.id,
          passengerId: user.sub,
          pickupStopId: pickupStop.id,
          dropoffStopId: dropoffStop.id,
          pickupSequence: pickupStop.sequence,
          dropoffSequence: dropoffStop.sequence,
          seats: input.seats,
          fareSnapshot: toDecimal(fare.totalFare),
          currency: fare.currency,
          status: SeatHoldStatus.ACTIVE,
          expiresAt,
          idempotencyKey: input.idempotencyKey,
        },
        include: { pickupStop: true, dropoffStop: true },
      });

      await tx.outboxEvent.create({
        data: {
          eventType: 'HoldCreated',
          aggregateId: ride.id,
          payload: { holdId: hold.id, rideId: ride.id, seats: hold.seats, expiresAt },
        },
      });

      return { ...hold, fareBreakdown: fare };
    });

    this.realtime?.emitAvailabilityUpdate(result.rideId, {
      event: 'hold_created',
      seatsDelta: -result.seats,
    });

    return result;
  }

  async getHold(user: AuthUser, holdId: string) {
    const hold = await this.prisma.seatHold.findUnique({
      where: { id: holdId },
      include: { ride: true, pickupStop: true, dropoffStop: true, booking: true },
    });
    if (!hold) throw new NotFoundException('Seat hold not found.');
    if (user.role !== UserRole.ADMIN && hold.passengerId !== user.sub) {
      throw new ForbiddenException('Access denied to this seat hold.');
    }
    return hold;
  }

  /**
   * Idempotent checkout: converts an ACTIVE, unexpired seat hold into a CONFIRMED booking,
   * creates segment reservations, payment record, balanced double-entry ledger entries,
   * and an outbox event in a single atomic transaction.
   */
  async checkoutHold(
    user: AuthUser,
    holdId: string,
    input: { idempotencyKey?: string; paymentMethod: 'sandbox' | 'wallet' | 'razorpay' | 'stripe' },
  ) {
    // 1. Block sandbox checkout in production
    if (input.paymentMethod === 'sandbox' && isProduction()) {
      throw new ForbiddenException('Sandbox checkout is disabled in production.');
    }

    // 2. Never mark external provider payments paid without server-side verification
    if (input.paymentMethod === 'razorpay') {
      if (!process.env.RAZORPAY_KEY_SECRET) {
        throw new BadRequestException(
          "External payment provider 'razorpay' is not configured. Provide RAZORPAY_KEY_SECRET in .env.",
        );
      }
      throw new BadRequestException(
        'Razorpay payments cannot be marked paid during direct checkout without server-side order and signature/webhook verification.',
      );
    }

    if (input.paymentMethod === 'stripe') {
      if (!process.env.STRIPE_SECRET_KEY) {
        throw new BadRequestException(
          "External payment provider 'stripe' is not configured. Provide STRIPE_SECRET_KEY in .env.",
        );
      }
      throw new BadRequestException(
        'Stripe payments cannot be marked paid during direct checkout without server-side PaymentIntent/webhook verification.',
      );
    }

    const paymentKey = input.idempotencyKey || `checkout-${holdId}`;

    // Fast path for retried checkout
    const existingPayment = await this.prisma.payment.findUnique({
      where: { idempotencyKey: paymentKey },
      include: {
        booking: {
          include: {
            ride: true,
            pickupStop: true,
            dropoffStop: true,
            segments: true,
          },
        },
      },
    });
    if (existingPayment) {
      if (existingPayment.booking.passengerId !== user.sub && user.role !== UserRole.ADMIN) {
        throw new ForbiddenException('Access denied.');
      }
      return { payment: existingPayment, booking: existingPayment.booking, idempotentReplay: true };
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const hold = await tx.seatHold.findUnique({ where: { id: holdId } });
      if (!hold) throw new NotFoundException('Seat hold not found.');
      if (hold.passengerId !== user.sub && user.role !== UserRole.ADMIN) {
        throw new ForbiddenException('Access denied to this seat hold.');
      }

      await this.prisma.lockRideForUpdate(tx, hold.rideId);

      const freshHold = await tx.seatHold.findUnique({ where: { id: holdId } });
      if (!freshHold || freshHold.status !== SeatHoldStatus.ACTIVE) {
        throw new ConflictException(`Seat hold is no longer active (status: ${freshHold?.status}).`);
      }
      if (freshHold.expiresAt <= new Date()) {
        await tx.seatHold.update({
          where: { id: holdId },
          data: { status: SeatHoldStatus.EXPIRED },
        });
        throw new ConflictException('Seat hold has expired. Please search and hold seats again.');
      }

      const { total: fareTotal, platformFee, driverPayable } = splitCommission(
        freshHold.fareSnapshot,
        PLATFORM_COMMISSION_RATE,
      );

      // Atomic conditional wallet debit prevents simultaneous checkouts on
      // different rides from overspending the same wallet.
      let walletId: string | undefined;
      if (input.paymentMethod === 'wallet') {
        const debitResult = await tx.walletAccount.updateMany({
          where: {
            userId: freshHold.passengerId,
            balance: { gte: fareTotal },
          },
          data: {
            balance: { decrement: fareTotal },
          },
        });
        if (debitResult.count !== 1) {
          throw new BadRequestException('Insufficient wallet balance for this booking.');
        }
        const wallet = await tx.walletAccount.findUnique({
          where: { userId: freshHold.passengerId },
        });
        walletId = wallet?.id;
      }

      const bookingRef = generateBookingReference();
      const booking = await tx.booking.create({
        data: {
          bookingReference: bookingRef,
          rideId: freshHold.rideId,
          passengerId: freshHold.passengerId,
          holdId: freshHold.id,
          pickupStopId: freshHold.pickupStopId,
          dropoffStopId: freshHold.dropoffStopId,
          pickupSequence: freshHold.pickupSequence,
          dropoffSequence: freshHold.dropoffSequence,
          seats: freshHold.seats,
          fareAmount: fareTotal,
          currency: freshHold.currency,
          status: BookingStatus.CONFIRMED,
        },
        include: { pickupStop: true, dropoffStop: true, ride: true },
      });

      // Create explicit per-segment occupancy rows
      const segmentRows = [];
      for (let seg = freshHold.pickupSequence; seg < freshHold.dropoffSequence; seg++) {
        segmentRows.push({
          rideId: freshHold.rideId,
          bookingId: booking.id,
          segmentIndex: seg,
          seats: freshHold.seats,
          isActive: true,
        });
      }
      await tx.segmentReservation.createMany({ data: segmentRows });

      await tx.seatHold.update({
        where: { id: freshHold.id },
        data: { status: SeatHoldStatus.CONVERTED },
      });

      const payment = await tx.payment.create({
        data: {
          bookingId: booking.id,
          provider: input.paymentMethod,
          providerPaymentId: `${input.paymentMethod}_${generateOpaqueToken(8)}`,
          amount: fareTotal,
          currency: freshHold.currency,
          status: PaymentStatus.SUCCEEDED,
          idempotencyKey: paymentKey,
        },
      });

      // Double-entry immutable ledger entries (sum DEBITS === sum CREDITS)
      const txId = `ledger_${generateOpaqueToken(8)}`;
      await tx.ledgerEntry.createMany({
        data: [
          {
            transactionId: txId,
            accountCode: input.paymentMethod === 'wallet' ? 'WALLET' : 'PASSENGER_CLEARING',
            walletId,
            paymentId: payment.id,
            entryType: LedgerEntryType.DEBIT,
            amount: fareTotal,
            currency: freshHold.currency,
            description: `Booking payment ${bookingRef}`,
          },
          {
            transactionId: txId,
            accountCode: 'DRIVER_PAYABLE',
            paymentId: payment.id,
            entryType: LedgerEntryType.CREDIT,
            amount: driverPayable,
            currency: freshHold.currency,
            description: `Driver share for ${bookingRef}`,
          },
          {
            transactionId: txId,
            accountCode: 'PLATFORM_REVENUE',
            paymentId: payment.id,
            entryType: LedgerEntryType.CREDIT,
            amount: platformFee,
            currency: freshHold.currency,
            description: `Platform fee for ${bookingRef}`,
          },
        ],
      });

      await tx.outboxEvent.create({
        data: {
          eventType: 'BookingConfirmed',
          aggregateId: booking.id,
          payload: {
            bookingId: booking.id,
            bookingReference: bookingRef,
            rideId: booking.rideId,
            seats: booking.seats,
          },
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.sub,
          action: 'BOOKING_CONFIRMED',
          entityType: 'Booking',
          entityId: booking.id,
          metadata: { bookingReference: bookingRef, amount: fareTotal.toFixed(2), paymentMethod: input.paymentMethod },
        },
      });

      return { payment, booking, idempotentReplay: false };
    });

    this.realtime?.emitAvailabilityUpdate(result.booking.rideId, {
      event: 'booking_confirmed',
      seatsDelta: 0,
    });

    return result;
  }

  /**
   * Idempotent cancellation: acquires the ride row lock FIRST, rechecks booking
   * status under the lock, releases reserved segment capacity once, performs a
   * conditional payment refund transition, and logs audit event.
   */
  async cancelBooking(user: AuthUser, bookingId: string, reason?: string) {
    const result = await this.prisma.$transaction(async (tx) => {
      const initial = await tx.booking.findUnique({
        where: { id: bookingId },
        select: { id: true, rideId: true, passengerId: true },
      });
      if (!initial) throw new NotFoundException('Booking not found.');
      if (user.role !== UserRole.ADMIN && initial.passengerId !== user.sub) {
        throw new ForbiddenException('Only the passenger or an admin can cancel this booking.');
      }

      // Acquire row-level lock BEFORE checking mutable booking/payment status
      await this.prisma.lockRideForUpdate(tx, initial.rideId);

      // Recheck booking status & payments strictly AFTER the lock is held
      const booking = await tx.booking.findUnique({
        where: { id: bookingId },
        include: { payments: true, ride: true },
      });
      if (!booking) throw new NotFoundException('Booking not found.');

      // Idempotent duplicate cancellation check (now race-free)
      if (booking.status === BookingStatus.CANCELLED) {
        return { booking, alreadyCancelled: true };
      }
      if (booking.status === BookingStatus.COMPLETED) {
        throw new BadRequestException('Completed bookings cannot be cancelled.');
      }

      const updated = await tx.booking.update({
        where: { id: bookingId },
        data: {
          status: BookingStatus.CANCELLED,
          cancellationReason: reason ?? 'Cancelled by user',
          cancelledAt: new Date(),
        },
      });

      // Release segment occupancy exactly once
      await tx.segmentReservation.updateMany({
        where: { bookingId, isActive: true },
        data: { isActive: false },
      });

      // Refund payment & credit wallet with balanced ledger reversal (guarded by conditional update)
      const succeededPayment = booking.payments.find((p) => p.status === PaymentStatus.SUCCEEDED);
      if (succeededPayment) {
        const refundTransition = await tx.payment.updateMany({
          where: { id: succeededPayment.id, status: PaymentStatus.SUCCEEDED },
          data: { status: PaymentStatus.REFUNDED, refundedAmount: succeededPayment.amount },
        });

        if (refundTransition.count === 1) {
          const { total: refundTotal, platformFee, driverPayable: driverShare } = splitCommission(
            succeededPayment.amount,
            PLATFORM_COMMISSION_RATE,
          );

          const wallet = await tx.walletAccount.upsert({
            where: { userId: booking.passengerId },
            create: {
              userId: booking.passengerId,
              balance: refundTotal,
              currency: succeededPayment.currency,
            },
            update: { balance: { increment: refundTotal } },
          });

          const txId = `refund_${generateOpaqueToken(8)}`;
          await tx.ledgerEntry.createMany({
            data: [
              {
                transactionId: txId,
                accountCode: 'DRIVER_PAYABLE',
                paymentId: succeededPayment.id,
                entryType: LedgerEntryType.DEBIT,
                amount: driverShare,
                currency: succeededPayment.currency,
                description: `Refund reversal for ${booking.bookingReference}`,
              },
              {
                transactionId: txId,
                accountCode: 'PLATFORM_REVENUE',
                paymentId: succeededPayment.id,
                entryType: LedgerEntryType.DEBIT,
                amount: platformFee,
                currency: succeededPayment.currency,
                description: `Fee reversal for ${booking.bookingReference}`,
              },
              {
                transactionId: txId,
                accountCode: 'WALLET',
                walletId: wallet.id,
                paymentId: succeededPayment.id,
                entryType: LedgerEntryType.CREDIT,
                amount: refundTotal,
                currency: succeededPayment.currency,
                description: `Refund credit for ${booking.bookingReference}`,
              },
            ],
          });
        }
      }

      await tx.outboxEvent.create({
        data: {
          eventType: 'BookingCancelled',
          aggregateId: booking.id,
          payload: { bookingId: booking.id, rideId: booking.rideId, seatsReleased: booking.seats },
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.sub,
          action: 'BOOKING_CANCELLED',
          entityType: 'Booking',
          entityId: booking.id,
          metadata: { reason, bookingReference: booking.bookingReference },
        },
      });

      return { booking: updated, alreadyCancelled: false };
    });

    if (!result.alreadyCancelled) {
      this.realtime?.emitAvailabilityUpdate(result.booking.rideId, {
        event: 'booking_cancelled',
        seatsDelta: result.booking.seats,
      });
    }

    return result;
  }

  async getMyBookings(user: AuthUser) {
    return this.prisma.booking.findMany({
      where: { passengerId: user.sub },
      include: {
        ride: {
          include: {
            vehicle: true,
            driver: { include: { user: { select: { fullName: true } } } },
          },
        },
        pickupStop: true,
        dropoffStop: true,
        payments: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getBookingById(user: AuthUser, bookingId: string) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        ride: { include: { stops: { orderBy: { sequence: 'asc' } }, vehicle: true } },
        pickupStop: true,
        dropoffStop: true,
        payments: true,
        segments: true,
      },
    });
    if (!booking) throw new NotFoundException('Booking not found.');
    if (user.role !== UserRole.ADMIN && booking.passengerId !== user.sub) {
      throw new ForbiddenException('Access denied.');
    }
    return booking;
  }

  async expireStaleHolds(): Promise<number> {
    const now = new Date();
    const expired = await this.prisma.seatHold.findMany({
      where: { status: SeatHoldStatus.ACTIVE, expiresAt: { lte: now } },
      select: { id: true, rideId: true },
    });

    if (expired.length === 0) {
      return 0;
    }

    const result = await this.prisma.seatHold.updateMany({
      where: {
        id: { in: expired.map((h) => h.id) },
        status: SeatHoldStatus.ACTIVE,
      },
      data: { status: SeatHoldStatus.EXPIRED },
    });

    if (result.count > 0) {
      this.logger.log(`Expired ${result.count} stale seat hold(s).`);
      const uniqueRideIds = new Set(expired.map((h) => h.rideId));
      for (const rideId of uniqueRideIds) {
        this.realtime?.emitAvailabilityUpdate(rideId, {
          event: 'holds_expired',
        });
      }
    }

    return result.count;
  }
}
