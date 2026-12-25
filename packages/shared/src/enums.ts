export enum UserRole {
  PASSENGER = 'PASSENGER',
  DRIVER = 'DRIVER',
  ADMIN = 'ADMIN',
  ORG_ADMIN = 'ORG_ADMIN',
}

export enum RideStatus {
  SCHEDULED = 'SCHEDULED',
  REQUESTED = 'REQUESTED',
  SEARCHING = 'SEARCHING',
  DRIVER_ASSIGNED = 'DRIVER_ASSIGNED',
  DRIVER_ARRIVING = 'DRIVER_ARRIVING',
  IN_PROGRESS = 'IN_PROGRESS',
  COMPLETED = 'COMPLETED',
  CANCELLED = 'CANCELLED',
  FAILED_ASSIGNMENT = 'FAILED_ASSIGNMENT',
}

export enum SeatHoldStatus {
  ACTIVE = 'ACTIVE',
  CONVERTED = 'CONVERTED',
  EXPIRED = 'EXPIRED',
  CANCELLED = 'CANCELLED',
}

export enum BookingStatus {
  PENDING_PAYMENT = 'PENDING_PAYMENT',
  CONFIRMED = 'CONFIRMED',
  COMPLETED = 'COMPLETED',
  CANCELLED = 'CANCELLED',
}

export enum PaymentStatus {
  CREATED = 'CREATED',
  PENDING = 'PENDING',
  SUCCEEDED = 'SUCCEEDED',
  FAILED = 'FAILED',
  CANCELLED = 'CANCELLED',
  REFUND_PENDING = 'REFUND_PENDING',
  REFUNDED = 'REFUNDED',
}

export enum LedgerEntryType {
  DEBIT = 'DEBIT',
  CREDIT = 'CREDIT',
}

export enum VehicleType {
  HATCHBACK = 'HATCHBACK',
  SEDAN = 'SEDAN',
  SUV = 'SUV',
  VAN = 'VAN',
  TWO_WHEELER = 'TWO_WHEELER',
}

export enum AiAlertStatus {
  OPEN = 'OPEN',
  APPROVED = 'APPROVED',
  REJECTED = 'REJECTED',
  DISMISSED = 'DISMISSED',
  RESOLVED = 'RESOLVED',
}

export enum AiAlertSeverity {
  LOW = 'LOW',
  MEDIUM = 'MEDIUM',
  HIGH = 'HIGH',
  CRITICAL = 'CRITICAL',
}

export const RIDE_ALLOWED_TRANSITIONS: Record<RideStatus, RideStatus[]> = {
  [RideStatus.SCHEDULED]: [RideStatus.DRIVER_ARRIVING, RideStatus.IN_PROGRESS, RideStatus.CANCELLED],
  [RideStatus.REQUESTED]: [RideStatus.SEARCHING, RideStatus.CANCELLED],
  [RideStatus.SEARCHING]: [RideStatus.DRIVER_ASSIGNED, RideStatus.FAILED_ASSIGNMENT, RideStatus.CANCELLED],
  [RideStatus.DRIVER_ASSIGNED]: [RideStatus.DRIVER_ARRIVING, RideStatus.IN_PROGRESS, RideStatus.CANCELLED],
  [RideStatus.DRIVER_ARRIVING]: [RideStatus.IN_PROGRESS, RideStatus.CANCELLED],
  [RideStatus.IN_PROGRESS]: [RideStatus.COMPLETED, RideStatus.CANCELLED],
  [RideStatus.COMPLETED]: [],
  [RideStatus.CANCELLED]: [],
  [RideStatus.FAILED_ASSIGNMENT]: [RideStatus.SEARCHING, RideStatus.CANCELLED],
};

export function canTransitionRide(from: RideStatus, to: RideStatus): boolean {
  return RIDE_ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}
