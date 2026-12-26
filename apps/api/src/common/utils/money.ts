import { createHmac, timingSafeEqual } from 'node:crypto';
import { Prisma } from '@prisma/client';

/**
 * Splits a monetary amount into total, platform fee, and driver payable using
 * integer minor units (cents/paise) so platformFee + driverPayable === total exactly.
 */
export function splitCommission(
  total: Prisma.Decimal | number | string,
  commissionRate = 0.2,
): {
  total: Prisma.Decimal;
  platformFee: Prisma.Decimal;
  driverPayable: Prisma.Decimal;
} {
  const totalMinor = Math.round(Number(total) * 100);
  const platformFeeMinor = Math.round(totalMinor * commissionRate);
  const driverPayableMinor = totalMinor - platformFeeMinor;

  return {
    total: new Prisma.Decimal((totalMinor / 100).toFixed(2)),
    platformFee: new Prisma.Decimal((platformFeeMinor / 100).toFixed(2)),
    driverPayable: new Prisma.Decimal((driverPayableMinor / 100).toFixed(2)),
  };
}

export function toDecimal(value: Prisma.Decimal | number | string): Prisma.Decimal {
  const minor = Math.round(Number(value) * 100);
  return new Prisma.Decimal((minor / 100).toFixed(2));
}

/**
 * Verifies a Razorpay payment signature using HMAC-SHA256 in constant time.
 */
export function verifyRazorpaySignature(
  orderId: string,
  paymentId: string,
  signature: string,
  secret: string,
): boolean {
  if (!orderId || !paymentId || !signature || !secret) {
    return false;
  }
  const expected = createHmac('sha256', secret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');

  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(signature, 'utf8');
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return timingSafeEqual(expectedBuf, providedBuf);
}
