import 'dotenv/config';
import { Prisma, PrismaClient, RideStatus, UserRole, VehicleType } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

function requireSeedPassword(envName) {
  const value = process.env[envName]?.trim();
  if (!value) {
    throw new Error(
      `Missing required seed password environment variable: ${envName}. ` +
        'Set SEED_ADMIN_PASSWORD, SEED_DRIVER_PASSWORD, and SEED_PASSENGER_PASSWORD before running the seed script.',
    );
  }
  if (value.length < 8) {
    throw new Error(`${envName} must be at least 8 characters long.`);
  }
  return value;
}

export function getSeedConfig(env = process.env) {
  const adminPassword = env.SEED_ADMIN_PASSWORD?.trim();
  const driverPassword = env.SEED_DRIVER_PASSWORD?.trim();
  const passengerPassword = env.SEED_PASSENGER_PASSWORD?.trim();

  for (const [name, value] of [
    ['SEED_ADMIN_PASSWORD', adminPassword],
    ['SEED_DRIVER_PASSWORD', driverPassword],
    ['SEED_PASSENGER_PASSWORD', passengerPassword],
  ]) {
    if (!value) {
      throw new Error(`Missing required seed password environment variable: ${name}`);
    }
    if (value.length < 8) {
      throw new Error(`${name} must be at least 8 characters long.`);
    }
  }

  return {
    adminEmail: (env.SEED_ADMIN_EMAIL || 'admin@kinroute.local').toLowerCase(),
    driverEmail: (env.SEED_DRIVER_EMAIL || 'driver@kinroute.local').toLowerCase(),
    passengerEmail: (env.SEED_PASSENGER_EMAIL || 'passenger@kinroute.local').toLowerCase(),
    adminPassword,
    driverPassword,
    passengerPassword,
    currency: env.DEFAULT_CURRENCY || 'INR',
  };
}

async function main() {
  const config = getSeedConfig();
  const [adminHash, driverHash, passengerHash] = await Promise.all([
    bcrypt.hash(config.adminPassword, 10),
    bcrypt.hash(config.driverPassword, 10),
    bcrypt.hash(config.passengerPassword, 10),
  ]);

  // 1. Seed Admin user
  const admin = await prisma.user.upsert({
    where: { email: config.adminEmail },
    create: {
      email: config.adminEmail,
      passwordHash: adminHash,
      fullName: 'KINROUTE Admin',
      role: UserRole.ADMIN,
      isVerified: true,
      isActive: true,
      walletAccount: {
        create: { currency: config.currency, balance: new Prisma.Decimal('0.00') },
      },
    },
    update: {
      passwordHash: adminHash,
      role: UserRole.ADMIN,
      isVerified: true,
      isActive: true,
    },
  });

  // 2. Seed Approved Driver + Vehicle
  const driverUser = await prisma.user.upsert({
    where: { email: config.driverEmail },
    create: {
      email: config.driverEmail,
      passwordHash: driverHash,
      fullName: 'Aarav Sen (Approved Driver)',
      phone: '+919800000001',
      role: UserRole.DRIVER,
      isVerified: true,
      isActive: true,
      walletAccount: {
        create: { currency: config.currency, balance: new Prisma.Decimal('0.00') },
      },
    },
    update: {
      passwordHash: driverHash,
      role: UserRole.DRIVER,
      isVerified: true,
      isActive: true,
    },
  });

  const driverProfile = await prisma.driverProfile.upsert({
    where: { userId: driverUser.id },
    create: {
      userId: driverUser.id,
      licenseNumber: 'WB01-2026-KIN001',
      isApproved: true,
      isOnline: true,
      reliabilityScore: 0.96,
      currentLat: 22.5726,
      currentLng: 88.3639,
      lastSequence: 1,
      lastLocationAt: new Date(),
    },
    update: {
      isApproved: true,
      isOnline: true,
      lastLocationAt: new Date(),
    },
  });

  const vehicle = await prisma.vehicle.upsert({
    where: { plateNumber: 'KA-01-KR-2026' },
    create: {
      driverProfileId: driverProfile.id,
      make: 'Hyundai',
      model: 'Creta',
      year: 2025,
      plateNumber: 'KA-01-KR-2026',
      color: 'Silver',
      vehicleType: VehicleType.SUV,
      seatCapacity: 4,
      fuelEfficiencyKmPerL: 16.5,
      isActive: true,
    },
    update: {
      driverProfileId: driverProfile.id,
      isActive: true,
    },
  });

  // 3. Seed Passenger
  const passenger = await prisma.user.upsert({
    where: { email: config.passengerEmail },
    create: {
      email: config.passengerEmail,
      passwordHash: passengerHash,
      fullName: 'Meera Nair (Passenger)',
      phone: '+919800000002',
      role: UserRole.PASSENGER,
      isVerified: true,
      isActive: true,
      walletAccount: {
        create: { currency: config.currency, balance: new Prisma.Decimal('0.00') },
      },
    },
    update: {
      passwordHash: passengerHash,
      role: UserRole.PASSENGER,
      isVerified: true,
      isActive: true,
    },
  });

  // Ensure wallets exist even for previously created users
  for (const userId of [admin.id, driverUser.id, passenger.id]) {
    await prisma.walletAccount.upsert({
      where: { userId },
      create: { userId, currency: config.currency, balance: new Prisma.Decimal('0.00') },
      update: {},
    });
  }

  // 4. Seed Sample Multi-Stop Rides (idempotent via origin/destination/driver check)
  const baseDeparture = new Date(Date.now() + 2 * 60 * 60 * 1000);
  const sampleRides = [
    {
      originName: 'Koramangala',
      destinationName: 'Whitefield',
      departureTime: baseDeparture,
      totalCapacity: 4,
      baseFarePerKm: new Prisma.Decimal('10.00'),
      stops: [
        { name: 'Koramangala', lat: 12.9352, lng: 77.6245, offsetMin: 0 },
        { name: 'HSR Layout', lat: 12.9121, lng: 77.6446, offsetMin: 15 },
        { name: 'Bellandur', lat: 12.925, lng: 77.6762, offsetMin: 30 },
        { name: 'Marathahalli', lat: 12.9591, lng: 77.6974, offsetMin: 50 },
        { name: 'Whitefield', lat: 12.9698, lng: 77.7499, offsetMin: 75 },
      ],
    },
    {
      originName: 'Kolkata',
      destinationName: 'Burdwan',
      departureTime: new Date(baseDeparture.getTime() + 4 * 60 * 60 * 1000),
      totalCapacity: 3,
      baseFarePerKm: new Prisma.Decimal('8.50'),
      stops: [
        { name: 'Kolkata', lat: 22.5726, lng: 88.3639, offsetMin: 0 },
        { name: 'Dankuni', lat: 22.6681, lng: 88.2932, offsetMin: 25 },
        { name: 'Singur', lat: 22.811, lng: 88.2345, offsetMin: 55 },
        { name: 'Burdwan', lat: 23.2324, lng: 87.8615, offsetMin: 120 },
      ],
    },
  ];

  let ridesCreated = 0;
  for (const rideDef of sampleRides) {
    const existing = await prisma.ride.findFirst({
      where: {
        driverProfileId: driverProfile.id,
        originName: rideDef.originName,
        destinationName: rideDef.destinationName,
      },
    });
    if (existing) continue;

    await prisma.ride.create({
      data: {
        driverProfileId: driverProfile.id,
        vehicleId: vehicle.id,
        originName: rideDef.originName,
        destinationName: rideDef.destinationName,
        departureTime: rideDef.departureTime,
        totalCapacity: rideDef.totalCapacity,
        baseFarePerKm: rideDef.baseFarePerKm,
        status: RideStatus.SCHEDULED,
        stops: {
          create: rideDef.stops.map((s, idx) => {
            const ts = new Date(rideDef.departureTime.getTime() + s.offsetMin * 60 * 1000);
            return {
              sequence: idx,
              name: s.name,
              lat: s.lat,
              lng: s.lng,
              estimatedArrival: ts,
              estimatedDeparture: new Date(ts.getTime() + 2 * 60 * 1000),
            };
          }),
        },
      },
    });
    ridesCreated += 1;
  }

  console.log(
    JSON.stringify(
      {
        seeded: true,
        adminEmail: admin.email,
        driverEmail: driverUser.email,
        driverApproved: driverProfile.isApproved,
        passengerEmail: passenger.email,
        vehiclePlate: vehicle.plateNumber,
        ridesCreated,
      },
      null,
      2,
    ),
  );
}

// Execute only when run directly
if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('seed.mjs')) {
  main()
    .catch((err) => {
      console.error('Seed failed:', err.message);
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
