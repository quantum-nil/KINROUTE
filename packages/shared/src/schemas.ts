import { z } from 'zod';
import { UserRole, VehicleType } from './enums';

export const coordinatesSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

export const registerSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(8).max(128),
  fullName: z.string().min(2).max(120),
  phone: z.string().min(7).max(20).optional(),
  role: z.enum([UserRole.PASSENGER, UserRole.DRIVER, UserRole.ORG_ADMIN]).default(UserRole.PASSENGER),
  organizationName: z.string().min(2).max(120).optional(),
});

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const refreshTokenSchema = z.object({
  refreshToken: z.string().min(10),
});

export const passwordResetRequestSchema = z.object({
  email: z.string().email(),
});

export const passwordResetConfirmSchema = z.object({
  token: z.string().min(10),
  newPassword: z.string().min(8).max(128),
});

export const createVehicleSchema = z.object({
  make: z.string().min(1).max(60),
  model: z.string().min(1).max(60),
  year: z.number().int().min(1990).max(2030),
  plateNumber: z.string().min(3).max(24),
  color: z.string().min(2).max(32),
  vehicleType: z.nativeEnum(VehicleType).default(VehicleType.SEDAN),
  seatCapacity: z.number().int().min(1).max(12),
  fuelEfficiencyKmPerL: z.number().positive().max(100).default(15),
});

export const rideStopInputSchema = z.object({
  name: z.string().min(1).max(120),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  sequence: z.number().int().min(0),
  estimatedArrival: z.string().datetime(),
  estimatedDeparture: z.string().datetime(),
});

export const createRideSchema = z.object({
  vehicleId: z.string().min(1),
  originName: z.string().min(1).max(120),
  destinationName: z.string().min(1).max(120),
  departureTime: z.string().datetime(),
  totalCapacity: z.number().int().min(1).max(12),
  baseFarePerKm: z.number().positive().max(500).optional(),
  bookingCutoffMinutes: z.number().int().min(0).max(1440).default(10),
  organizationId: z.string().optional(),
  isEnterpriseOnly: z.boolean().default(false),
  stops: z.array(rideStopInputSchema).min(2),
});

export const searchRidesSchema = z.object({
  origin: z.string().min(1).optional(),
  destination: z.string().min(1).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  passengers: z.coerce.number().int().min(1).max(8).default(1),
  originLat: z.coerce.number().min(-90).max(90).optional(),
  originLng: z.coerce.number().min(-180).max(180).optional(),
  destLat: z.coerce.number().min(-90).max(90).optional(),
  destLng: z.coerce.number().min(-180).max(180).optional(),
  maxDistanceKm: z.coerce.number().positive().max(100).default(15),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const createHoldSchema = z.object({
  rideId: z.string().min(1),
  pickupStopId: z.string().min(1),
  dropoffStopId: z.string().min(1),
  seats: z.number().int().min(1).max(8).default(1),
  idempotencyKey: z.string().min(8).max(128).optional(),
});

export const checkoutHoldSchema = z.object({
  idempotencyKey: z.string().min(8).max(128).optional(),
  paymentMethod: z.enum(['sandbox', 'wallet', 'razorpay', 'stripe']).default('sandbox'),
});

export const cancelBookingSchema = z.object({
  reason: z.string().max(300).optional(),
  idempotencyKey: z.string().min(8).max(128).optional(),
});

export const driverLocationUpdateSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  speedKmh: z.number().min(0).max(220).optional(),
  headingDeg: z.number().min(0).max(360).optional(),
  sequence: z.number().int().min(0),
  recordedAt: z.string().datetime(),
});

export const matchRequestSchema = z.object({
  pickupLat: z.number().min(-90).max(90),
  pickupLng: z.number().min(-180).max(180),
  dropoffLat: z.number().min(-90).max(90).optional(),
  dropoffLng: z.number().min(-180).max(180).optional(),
  maxRadiusKm: z.number().positive().max(50).default(10),
  vehicleType: z.nativeEnum(VehicleType).optional(),
  seatsRequired: z.number().int().min(1).max(8).default(1),
});

export const aiAlertDecisionSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED', 'DISMISSED']),
  note: z.string().max(500).optional(),
});

export const createOrgMemberSchema = z.object({
  email: z.string().email(),
  role: z.enum(['MEMBER', 'ORG_ADMIN']).default('MEMBER'),
});
