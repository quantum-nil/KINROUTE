import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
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
import { AuthUser } from '../common/decorators/current-user.decorator';
import { generateBookingReference, generateOpaqueToken } from '../common/utils/crypto';

const PLATFORM_COMMISSION_RATE = 0.2; // 20% platform revenue, 80% driver payable

@Injectable()
export class BookingsService {
  constructor(private readonly prisma: PrismaService) {}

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

    return this.prisma.$transaction(async (tx) => {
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
        policy: { ratePerKm: ride.baseFarePerKm },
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
          fareSnapshot: fare.totalFare,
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

    // In production with external providers (Razorpay/Stripe), order creation/verification
    // runs OUTSIDE the DB lock. Here we enforce sandbox/wallet verification directly.
    if ((input.paymentMethod === 'razorpay' || input.paymentMethod === 'stripe') && !process.env.RAZORPAY_KEY_SECRET && !process.env.STRIPE_SECRET_KEY) {
      throw new BadRequestException(
        `External payment provider '${input.paymentMethod}' is not configured. Provide API keys in .env or use 'sandbox'/'wallet'.`,
      );
    }

    return this.prisma.$transaction(async (tx) => {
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

      // Wallet balance check if paying by wallet
      let walletId: string | undefined;
      if (input.paymentMethod === 'wallet') {
        const wallet = await tx.walletAccount.findUnique({ where: { userId: user.sub } });
        if (!wallet || wallet.balance < freshHold.fareSnapshot) {
          throw new BadRequestException('Insufficient wallet balance for this booking.');
        }
        walletId = wallet.id;
        await tx.walletAccount.update({
          where: { id: wallet.id },
          data: { balance: { decrement: freshHold.fareSnapshot } },
        });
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
          fareAmount: freshHold.fareSnapshot,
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
          amount: freshHold.fareSnapshot,
          currency: freshHold.currency,
          status: PaymentStatus.SUCCEEDED,
          idempotencyKey: paymentKey,
        },
      });

      // Double-entry immutable ledger entries (sum DEBITS === sum CREDITS)
      const txId = `ledger_${generateOpaqueToken(8)}`;
      const platformFee = Number((freshHold.fareSnapshot * PLATFORM_COMMISSION_RATE).toFixed(2));
      const driverPayable = Number((freshHold.fareSnapshot - platformFee).toFixed(2));

      await tx.ledgerEntry.createMany({
        data: [
          {
            transactionId: txId,
            accountCode: input.paymentMethod === 'wallet' ? 'WALLET' : 'PASSENGER_CLEARING',
            walletId,
            paymentId: payment.id,
            entryType: LedgerEntryType.DEBIT,
            amount: freshHold.fareSnapshot,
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
          metadata: { bookingReference: bookingRef, amount: freshHold.fareSnapshot, paymentMethod: input.paymentMethod },
        },
      });

      return { payment, booking, idempotentReplay: false };
    });
  }

  /**
   * Idempotent cancellation: releases reserved segment capacity once,
   * records refund ledger reversal, and logs audit event.
   */
  async cancelBooking(user: AuthUser, bookingId: string, reason?: string) {
    return this.prisma.$transaction(async (tx) => {
      const booking = await tx.booking.findUnique({
        where: { id: bookingId },
        include: { payments: true, ride: true },
      });
      if (!booking) throw new NotFoundException('Booking not found.');
      if (user.role !== UserRole.ADMIN && booking.passengerId !== user.sub) {
        throw new ForbiddenException('Only the passenger or an admin can cancel this booking.');
      }

      // Idempotent duplicate cancellation check
      if (booking.status === BookingStatus.CANCELLED) {
        return { booking, alreadyCancelled: true };
      }
      if (booking.status === BookingStatus.COMPLETED) {
        throw new BadRequestException('Completed bookings cannot be cancelled.');
      }

      await this.prisma.lockRideForUpdate(tx, booking.rideId);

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

      // Refund payment & credit wallet with balanced ledger reversal
      const succeededPayment = booking.payments.find((p) => p.status === PaymentStatus.SUCCEEDED);
      if (succeededPayment) {
        await tx.payment.update({
          where: { id: succeededPayment.id },
          data: { status: PaymentStatus.REFUNDED, refundedAmount: succeededPayment.amount },
        });

        const wallet = await tx.walletAccount.upsert({
          where: { userId: booking.passengerId },
          create: { userId: booking.passengerId, balance: succeededPayment.amount, currency: succeededPayment.currency },
          update: { balance: { increment: succeededPayment.amount } },
        });

        const txId = `refund_${generateOpaqueToken(8)}`;
        const platformFee = Number((succeededPayment.amount * PLATFORM_COMMISSION_RATE).toFixed(2));
        const driverShare = Number((succeededPayment.amount - platformFee).toFixed(2));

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
              amount: succeededPayment.amount,
              currency: succeededPayment.currency,
              description: `Refund credit for ${booking.bookingReference}`,
            },
          ],
        });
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
    const result = await this.prisma.seatHold.updateMany({
      where: { status: SeatHoldStatus.ACTIVE, expiresAt: { lte: new Date() } },
      data: { status: SeatHoldStatus.EXPIRED },
    });
    return result.count;
  }
}
