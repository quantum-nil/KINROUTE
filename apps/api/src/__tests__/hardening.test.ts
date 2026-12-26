import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { BookingStatus, PaymentStatus, Prisma, SeatHoldStatus, UserRole } from '@prisma/client';
import { getJwtAccessSecret, getJwtRefreshSecret, validateStartupEnv } from '../common/config/env';
import { splitCommission, toDecimal, verifyRazorpaySignature } from '../common/utils/money';
import { PaymentsController } from '../payments/payments.controller';
import { BookingsService } from '../bookings/bookings.service';
import { AuthUser } from '../common/decorators/current-user.decorator';

const savedEnv = { ...process.env };

beforeEach(() => {
  process.env = { ...savedEnv };
});

afterEach(() => {
  process.env = { ...savedEnv };
});

const passengerUser: AuthUser = {
  sub: 'user_passenger_1',
  email: 'passenger@kinroute.test',
  role: UserRole.PASSENGER,
  fullName: 'Test Passenger',
};

describe('JWT secret configuration (no backup secrets)', () => {
  it('throws when JWT_ACCESS_SECRET is missing', () => {
    delete process.env.JWT_ACCESS_SECRET;
    assert.throws(() => getJwtAccessSecret(), /JWT_ACCESS_SECRET/);
  });

  it('throws when JWT_REFRESH_SECRET is missing', () => {
    delete process.env.JWT_REFRESH_SECRET;
    assert.throws(() => getJwtRefreshSecret(), /JWT_REFRESH_SECRET/);
  });

  it('validateStartupEnv fails when either secret is blank', () => {
    process.env.JWT_ACCESS_SECRET = 'valid-access-secret-32-chars-minimum!';
    process.env.JWT_REFRESH_SECRET = '   ';
    assert.throws(() => validateStartupEnv(), /JWT_REFRESH_SECRET/);
  });

  it('validateStartupEnv passes when both secrets are provided', () => {
    process.env.JWT_ACCESS_SECRET = 'valid-access-secret-32-chars-minimum!';
    process.env.JWT_REFRESH_SECRET = 'valid-refresh-secret-32-chars-minimum';
    assert.doesNotThrow(() => validateStartupEnv());
  });
});

describe('Decimal money utilities & Razorpay signature verification', () => {
  it('splits commission in integer minor units so debits equal credits exactly', () => {
    const { total, platformFee, driverPayable } = splitCommission('100.03', 0.2);
    assert.equal(total.toFixed(2), '100.03');
    assert.equal(platformFee.toFixed(2), '20.01');
    assert.equal(driverPayable.toFixed(2), '80.02');
    assert.equal(
      platformFee.add(driverPayable).toFixed(2),
      total.toFixed(2),
    );
  });

  it('converts numbers to 2-decimal Prisma.Decimal values', () => {
    const dec = toDecimal(49.999);
    assert.ok(dec instanceof Prisma.Decimal);
    assert.equal(dec.toFixed(2), '50.00');
  });

  it('verifies valid Razorpay HMAC-SHA256 signatures and rejects invalid ones', () => {
    const secret = 'rzp_test_secret_123';
    const orderId = 'order_abc';
    const paymentId = 'pay_xyz';
    const validSig = createHmac('sha256', secret)
      .update(`${orderId}|${paymentId}`)
      .digest('hex');

    assert.equal(verifyRazorpaySignature(orderId, paymentId, validSig, secret), true);
    assert.equal(verifyRazorpaySignature(orderId, paymentId, '0'.repeat(validSig.length), secret), false);
    assert.equal(verifyRazorpaySignature(orderId, paymentId, validSig, 'wrong_secret'), false);
    assert.equal(verifyRazorpaySignature('', paymentId, validSig, secret), false);
  });
});

describe('Production guards for sandbox top-up and sandbox checkout', () => {
  it('blocks sandbox wallet top-up in production', async () => {
    process.env.NODE_ENV = 'production';
    const controller = new PaymentsController({} as any);
    await assert.rejects(
      () => controller.sandboxTopup(passengerUser, { amount: 500 }),
      ForbiddenException,
    );
  });

  it('rejects invalid top-up amounts with BadRequestException outside production', async () => {
    process.env.NODE_ENV = 'test';
    const controller = new PaymentsController({} as any);
    await assert.rejects(
      () => controller.sandboxTopup(passengerUser, { amount: 0 }),
      BadRequestException,
    );
  });

  it('blocks sandbox checkout in production', async () => {
    process.env.NODE_ENV = 'production';
    const service = new BookingsService({} as any);
    await assert.rejects(
      () => service.checkoutHold(passengerUser, 'hold_1', { paymentMethod: 'sandbox' }),
      ForbiddenException,
    );
  });
});

describe('External payment verification guard (Razorpay / Stripe)', () => {
  it('refuses to mark Razorpay paid even when RAZORPAY_KEY_SECRET is set', async () => {
    process.env.NODE_ENV = 'development';
    process.env.RAZORPAY_KEY_SECRET = 'rzp_live_secret_configured';
    const service = new BookingsService({} as any);
    await assert.rejects(
      () => service.checkoutHold(passengerUser, 'hold_1', { paymentMethod: 'razorpay' }),
      BadRequestException,
    );
  });

  it('refuses to mark Stripe paid even when STRIPE_SECRET_KEY is set', async () => {
    process.env.NODE_ENV = 'development';
    process.env.STRIPE_SECRET_KEY = 'sk_live_secret_configured';
    const service = new BookingsService({} as any);
    await assert.rejects(
      () => service.checkoutHold(passengerUser, 'hold_1', { paymentMethod: 'stripe' }),
      BadRequestException,
    );
  });
});

describe('Double-refund prevention (recheck status after lock)', () => {
  it('does not refund when booking becomes CANCELLED while waiting for ride lock', async () => {
    let lockAcquired = false;
    let paymentUpdateCount = 0;
    let walletCreditCount = 0;

    const mockPrisma: any = {
      lockRideForUpdate: async () => {
        lockAcquired = true;
        return { id: 'ride_1', totalCapacity: 4, status: 'SCHEDULED' };
      },
      $transaction: async (fn: any) =>
        fn({
          booking: {
            findUnique: async ({ include }: any) => {
              // First read (before lock): only selects id/rideId/passengerId
              if (!include) {
                return { id: 'booking_1', rideId: 'ride_1', passengerId: passengerUser.sub };
              }
              // Second read (after lock): booking was cancelled by concurrent request!
              assert.equal(lockAcquired, true, 'must hold ride lock before rechecking booking status');
              return {
                id: 'booking_1',
                rideId: 'ride_1',
                passengerId: passengerUser.sub,
                bookingReference: 'KR-ABCDEF12',
                status: BookingStatus.CANCELLED,
                seats: 1,
                payments: [
                  {
                    id: 'pay_1',
                    status: PaymentStatus.SUCCEEDED,
                    amount: new Prisma.Decimal('100.00'),
                    currency: 'INR',
                  },
                ],
              };
            },
          },
          payment: {
            updateMany: async () => {
              paymentUpdateCount += 1;
              return { count: 1 };
            },
          },
          walletAccount: {
            upsert: async () => {
              walletCreditCount += 1;
              return { id: 'wallet_1' };
            },
          },
        }),
    };

    const service = new BookingsService(mockPrisma);
    const res = await service.cancelBooking(passengerUser, 'booking_1', 'duplicate cancel');
    assert.equal(res.alreadyCancelled, true);
    assert.equal(paymentUpdateCount, 0);
    assert.equal(walletCreditCount, 0);
  });
});

describe('Wallet overspend prevention (atomic conditional debit)', () => {
  it('rejects checkout when atomic conditional wallet debit matches 0 rows', async () => {
    const service = new BookingsService({
      payment: { findUnique: async () => null },
      lockRideForUpdate: async () => ({ id: 'ride_1', totalCapacity: 4, status: 'SCHEDULED' }),
      $transaction: async (fn: any) =>
        fn({
          seatHold: {
            findUnique: async () => ({
              id: 'hold_1',
              rideId: 'ride_1',
              passengerId: passengerUser.sub,
              pickupStopId: 's0',
              dropoffStopId: 's1',
              pickupSequence: 0,
              dropoffSequence: 1,
              seats: 1,
              fareSnapshot: new Prisma.Decimal('250.00'),
              currency: 'INR',
              status: SeatHoldStatus.ACTIVE,
              expiresAt: new Date(Date.now() + 60_000),
            }),
          },
          walletAccount: {
            updateMany: async ({ where }: any) => {
              assert.ok(where.balance?.gte, 'must guard wallet debit with balance >= fareTotal');
              return { count: 0 };
            },
          },
        }),
    } as any);

    await assert.rejects(
      () => service.checkoutHold(passengerUser, 'hold_1', { paymentMethod: 'wallet' }),
      BadRequestException,
    );
  });
});

describe('Expired-hold cleanup and realtime seat updates', () => {
  it('expires stale holds and emits advisory availability updates per affected ride', async () => {
    const emitted: Array<{ rideId: string; data: Record<string, unknown> }> = [];
    const mockRealtime: any = {
      emitAvailabilityUpdate: (rideId: string, data: Record<string, unknown>) => {
        emitted.push({ rideId, data });
      },
    };
    const mockPrisma: any = {
      seatHold: {
        findMany: async () => [
          { id: 'h1', rideId: 'ride_a' },
          { id: 'h2', rideId: 'ride_a' },
          { id: 'h3', rideId: 'ride_b' },
        ],
        updateMany: async () => ({ count: 3 }),
      },
    };

    const service = new BookingsService(mockPrisma, mockRealtime);
    const count = await service.expireStaleHolds();
    assert.equal(count, 3);
    assert.equal(emitted.length, 2);
    assert.deepEqual(
      emitted.map((e) => e.rideId).sort(),
      ['ride_a', 'ride_b'],
    );
  });

  it('starts and stops the scheduled hold cleanup timer cleanly', () => {
    process.env.HOLD_CLEANUP_INTERVAL_MS = '60000';
    const service = new BookingsService({
      seatHold: { findMany: async () => [] },
    } as any);
    service.onModuleInit();
    service.onModuleDestroy();
    // Verifies lifecycle hooks execute without throwing or leaking active handles
    assert.ok(true);
  });
});
