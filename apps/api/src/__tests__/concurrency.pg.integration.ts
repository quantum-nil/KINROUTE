import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { LedgerEntryType, Prisma, RideStatus, SeatHoldStatus, UserRole, VehicleType } from '@prisma/client';
import { PrismaService } from '../infrastructure/prisma/prisma.service';
import { BookingsService } from '../bookings/bookings.service';
import { AuthUser } from '../common/decorators/current-user.decorator';

const hasDatabase = Boolean(process.env.DATABASE_URL);

describe('PostgreSQL Concurrency Integration Tests', { skip: !hasDatabase }, () => {
  const prisma = new PrismaService();
  const bookings = new BookingsService(prisma);

  const runSuffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  let rideId = '';
  let stop0Id = '';
  let stop1Id = '';
  let ride2Id = '';
  let ride2Stop0Id = '';
  let ride2Stop1Id = '';
  let passengerUsers: AuthUser[] = [];

  before(async () => {
    await prisma.$connect();

    const driverUser = await prisma.user.create({
      data: {
        email: `driver_conc_${runSuffix}@kinroute.test`,
        passwordHash: 'not-used-in-test',
        fullName: 'Concurrency Driver',
        role: UserRole.DRIVER,
        isVerified: true,
        driverProfile: {
          create: {
            isApproved: true,
            isOnline: true,
          },
        },
      },
      include: { driverProfile: true },
    });

    const vehicle = await prisma.vehicle.create({
      data: {
        driverProfileId: driverUser.driverProfile!.id,
        make: 'Tata',
        model: 'Nexon',
        year: 2025,
        plateNumber: `KR-TEST-${runSuffix}`.slice(0, 24),
        color: 'White',
        vehicleType: VehicleType.SUV,
        seatCapacity: 4,
      },
    });

    const now = new Date(Date.now() + 3600_000);
    const ride = await prisma.ride.create({
      data: {
        driverProfileId: driverUser.driverProfile!.id,
        vehicleId: vehicle.id,
        originName: 'Stop A',
        destinationName: 'Stop B',
        departureTime: now,
        totalCapacity: 1, // Single seat for 100-way contention test
        baseFarePerKm: new Prisma.Decimal('10.00'),
        status: RideStatus.SCHEDULED,
        stops: {
          create: [
            {
              sequence: 0,
              name: 'Stop A',
              lat: 12.9352,
              lng: 77.6245,
              estimatedArrival: now,
              estimatedDeparture: now,
            },
            {
              sequence: 1,
              name: 'Stop B',
              lat: 12.9698,
              lng: 77.7499,
              estimatedArrival: new Date(now.getTime() + 30 * 60_000),
              estimatedDeparture: new Date(now.getTime() + 32 * 60_000),
            },
          ],
        },
      },
      include: { stops: { orderBy: { sequence: 'asc' } } },
    });

    rideId = ride.id;
    stop0Id = ride.stops[0].id;
    stop1Id = ride.stops[1].id;

    const ride2 = await prisma.ride.create({
      data: {
        driverProfileId: driverUser.driverProfile!.id,
        vehicleId: vehicle.id,
        originName: 'Stop C',
        destinationName: 'Stop D',
        departureTime: now,
        totalCapacity: 4,
        baseFarePerKm: new Prisma.Decimal('10.00'),
        status: RideStatus.SCHEDULED,
        stops: {
          create: [
            {
              sequence: 0,
              name: 'Stop C',
              lat: 12.9352,
              lng: 77.6245,
              estimatedArrival: now,
              estimatedDeparture: now,
            },
            {
              sequence: 1,
              name: 'Stop D',
              lat: 12.9698,
              lng: 77.7499,
              estimatedArrival: new Date(now.getTime() + 30 * 60_000),
              estimatedDeparture: new Date(now.getTime() + 32 * 60_000),
            },
          ],
        },
      },
      include: { stops: { orderBy: { sequence: 'asc' } } },
    });
    ride2Id = ride2.id;
    ride2Stop0Id = ride2.stops[0].id;
    ride2Stop1Id = ride2.stops[1].id;

    const created = await Promise.all(
      Array.from({ length: 100 }, (_, i) =>
        prisma.user.create({
          data: {
            email: `p_${i}_${runSuffix}@kinroute.test`,
            passwordHash: 'not-used-in-test',
            fullName: `Passenger ${i}`,
            role: UserRole.PASSENGER,
            walletAccount: {
              create: { currency: 'INR', balance: new Prisma.Decimal('0.00') },
            },
          },
        }),
      ),
    );
    passengerUsers = created.map((u) => ({
      sub: u.id,
      email: u.email,
      role: u.role,
      fullName: u.fullName,
    }));
  });

  after(async () => {
    await prisma.$disconnect();
  });

  it('allows exactly 1 of 100 simultaneous seat-hold requests for a single seat', async () => {
    const results = await Promise.allSettled(
      passengerUsers.map((user, idx) =>
        bookings.createSeatHold(user, {
          rideId,
          pickupStopId: stop0Id,
          dropoffStopId: stop1Id,
          seats: 1,
          idempotencyKey: `conc_hold_${runSuffix}_${idx}`,
        }),
      ),
    );

    const succeeded = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r) => r.status === 'rejected');

    assert.equal(succeeded.length, 1, `Expected exactly 1 succeeded hold, got ${succeeded.length}`);
    assert.equal(failed.length, 99, `Expected 99 rejected holds, got ${failed.length}`);

    const activeInDb = await prisma.seatHold.count({
      where: { rideId, status: SeatHoldStatus.ACTIVE },
    });
    assert.equal(activeInDb, 1);
  });

  it('prevents double refunds under concurrent cancelBooking calls', async () => {
    const user = passengerUsers[0];
    const hold = await bookings.createSeatHold(user, {
      rideId: ride2Id,
      pickupStopId: ride2Stop0Id,
      dropoffStopId: ride2Stop1Id,
      seats: 1,
      idempotencyKey: `refund_hold_${runSuffix}`,
    });

    const { booking } = await bookings.checkoutHold(user, hold.id, {
      paymentMethod: 'sandbox',
      idempotencyKey: `refund_pay_${runSuffix}`,
    });

    const beforeWallet = await prisma.walletAccount.findUnique({ where: { userId: user.sub } });
    const startBalance = Number(beforeWallet?.balance ?? 0);

    const cancelResults = await Promise.all(
      Array.from({ length: 10 }, () => bookings.cancelBooking(user, booking.id, 'race test')),
    );

    const newlyCancelled = cancelResults.filter((r) => !r.alreadyCancelled);
    assert.equal(newlyCancelled.length, 1, 'Expected exactly 1 cancellation to process refund');

    const afterWallet = await prisma.walletAccount.findUnique({ where: { userId: user.sub } });
    const refundedDelta = Number(afterWallet?.balance ?? 0) - startBalance;
    assert.equal(refundedDelta.toFixed(2), Number(booking.fareAmount).toFixed(2));
  });

  it('prevents simultaneous checkouts on different rides from overspending a wallet', async () => {
    const user = passengerUsers[1];
    const holdA = await bookings.createSeatHold(user, {
      rideId: ride2Id,
      pickupStopId: ride2Stop0Id,
      dropoffStopId: ride2Stop1Id,
      seats: 1,
      idempotencyKey: `wallet_a_${runSuffix}`,
    });
    const holdB = await bookings.createSeatHold(user, {
      rideId: ride2Id,
      pickupStopId: ride2Stop0Id,
      dropoffStopId: ride2Stop1Id,
      seats: 1,
      idempotencyKey: `wallet_b_${runSuffix}`,
    });

    // Fund wallet with ONLY enough for one hold
    await prisma.walletAccount.update({
      where: { userId: user.sub },
      data: { balance: holdA.fareSnapshot },
    });

    const outcomes = await Promise.allSettled([
      bookings.checkoutHold(user, holdA.id, {
        paymentMethod: 'wallet',
        idempotencyKey: `wallet_pay_a_${runSuffix}`,
      }),
      bookings.checkoutHold(user, holdB.id, {
        paymentMethod: 'wallet',
        idempotencyKey: `wallet_pay_b_${runSuffix}`,
      }),
    ]);

    const fulfilled = outcomes.filter((o) => o.status === 'fulfilled');
    const rejected = outcomes.filter((o) => o.status === 'rejected');
    assert.equal(fulfilled.length, 1, 'Only one wallet checkout should succeed');
    assert.equal(rejected.length, 1, 'Second concurrent wallet checkout must fail');

    const finalWallet = await prisma.walletAccount.findUnique({ where: { userId: user.sub } });
    assert.ok(Number(finalWallet?.balance ?? -1) >= 0, 'Wallet balance must never go negative');
  });

  it('keeps the double-entry ledger strictly balanced (SUM DEBIT == SUM CREDIT)', async () => {
    const grouped = await prisma.ledgerEntry.groupBy({
      by: ['entryType'],
      _sum: { amount: true },
    });
    const debits = Number(grouped.find((g) => g.entryType === LedgerEntryType.DEBIT)?._sum.amount ?? 0);
    const credits = Number(grouped.find((g) => g.entryType === LedgerEntryType.CREDIT)?._sum.amount ?? 0);
    assert.equal(debits.toFixed(2), credits.toFixed(2));
  });

  it('expires stale seat holds on demand', async () => {
    const user = passengerUsers[2];
    const expiredHold = await prisma.seatHold.create({
      data: {
        rideId: ride2Id,
        passengerId: user.sub,
        pickupStopId: ride2Stop0Id,
        dropoffStopId: ride2Stop1Id,
        pickupSequence: 0,
        dropoffSequence: 1,
        seats: 1,
        fareSnapshot: new Prisma.Decimal('50.00'),
        currency: 'INR',
        status: SeatHoldStatus.ACTIVE,
        expiresAt: new Date(Date.now() - 60_000),
      },
    });

    const count = await bookings.expireStaleHolds();
    assert.ok(count >= 1);

    const refreshed = await prisma.seatHold.findUnique({ where: { id: expiredHold.id } });
    assert.equal(refreshed?.status, SeatHoldStatus.EXPIRED);
  });
});
