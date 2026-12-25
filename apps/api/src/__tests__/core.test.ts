import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  generateBookingReference,
  generateOpaqueToken,
  hashPassword,
  sha256Hex,
  verifyPassword,
} from '../common/utils/crypto';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { createHoldSchema, registerSchema } from '@kinroute/shared';

describe('API Crypto Utilities', () => {
  it('hashes and verifies passwords with bcrypt', async () => {
    const hash = await hashPassword('StrongPass!23');
    assert.notEqual(hash, 'StrongPass!23');
    assert.equal(await verifyPassword('StrongPass!23', hash), true);
    assert.equal(await verifyPassword('WrongPass', hash), false);
  });

  it('generates non-guessable KR- booking references', () => {
    const a = generateBookingReference();
    const b = generateBookingReference();
    assert.match(a, /^KR-[0-9A-F]{8}$/);
    assert.notEqual(a, b);
  });

  it('hashes opaque tokens deterministically via SHA-256', () => {
    const token = generateOpaqueToken(16);
    assert.equal(sha256Hex(token).length, 64);
    assert.equal(sha256Hex(token), sha256Hex(token));
  });
});

describe('ZodValidationPipe', () => {
  it('accepts valid registration payload', () => {
    const pipe = new ZodValidationPipe(registerSchema);
    const out = pipe.transform({
      email: 'rider@kinroute.test',
      password: 'Password123',
      fullName: 'Test Rider',
      role: 'PASSENGER',
    });
    assert.equal(out.email, 'rider@kinroute.test');
  });

  it('rejects invalid seat count on hold creation with BadRequestException', () => {
    const pipe = new ZodValidationPipe(createHoldSchema);
    assert.throws(() =>
      pipe.transform({
        rideId: 'ride_1',
        pickupStopId: 'stop_0',
        dropoffStopId: 'stop_1',
        seats: 99,
      }),
    );
  });
});
