import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import jwt from 'jsonwebtoken';
import { UserRole } from '@prisma/client';
import { PrismaService } from '../infrastructure/prisma/prisma.service';
import {
  generateOpaqueToken,
  hashPassword,
  sha256Hex,
  verifyPassword,
} from '../common/utils/crypto';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { getJwtAccessSecret } from '../common/config/env';

@Injectable()
export class AuthService {
  constructor(private readonly prisma: PrismaService) {}

  private signAccessToken(user: { id: string; email: string; role: UserRole; fullName: string }): string {
    const secret = getJwtAccessSecret();
    const expiresIn = process.env.JWT_ACCESS_TTL || '15m';
    return jwt.sign(
      { sub: user.id, email: user.email, role: user.role, fullName: user.fullName },
      secret,
      { expiresIn } as jwt.SignOptions,
    );
  }

  private async issueSession(user: { id: string; email: string; role: UserRole; fullName: string }) {
    const accessToken = this.signAccessToken(user);
    const refreshToken = generateOpaqueToken(32);
    const tokenHash = sha256Hex(refreshToken);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    await this.prisma.refreshToken.create({
      data: { userId: user.id, tokenHash, expiresAt },
    });

    return {
      accessToken,
      refreshToken,
      expiresIn: process.env.JWT_ACCESS_TTL || '15m',
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
      },
    };
  }

  async register(input: {
    email: string;
    password: string;
    fullName: string;
    phone?: string;
    role: 'PASSENGER' | 'DRIVER' | 'ORG_ADMIN';
    organizationName?: string;
  }) {
    const existing = await this.prisma.user.findUnique({ where: { email: input.email.toLowerCase() } });
    if (existing) {
      throw new ConflictException('An account with this email already exists.');
    }

    const passwordHash = await hashPassword(input.password);

    const user = await this.prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email: input.email.toLowerCase(),
          passwordHash,
          fullName: input.fullName,
          phone: input.phone,
          role: input.role as UserRole,
        },
      });

      // Every user gets a wallet account initialized at 0 balance (reconciled via double-entry ledger)
      await tx.walletAccount.create({
        data: { userId: created.id, currency: process.env.DEFAULT_CURRENCY || 'INR', balance: 0 },
      });

      if (input.role === 'DRIVER') {
        await tx.driverProfile.create({
          data: { userId: created.id, isApproved: false, isOnline: false },
        });
      }

      if (input.role === 'ORG_ADMIN' && input.organizationName) {
        const org = await tx.organization.create({
          data: { name: input.organizationName },
        });
        await tx.organizationMember.create({
          data: { organizationId: org.id, userId: created.id, orgRole: 'ORG_ADMIN' },
        });
      }

      await tx.auditLog.create({
        data: {
          actorId: created.id,
          action: 'USER_REGISTERED',
          entityType: 'User',
          entityId: created.id,
          metadata: { role: input.role },
        },
      });

      return created;
    });

    return this.issueSession(user);
  }

  async login(input: { email: string; password: string }) {
    const user = await this.prisma.user.findUnique({ where: { email: input.email.toLowerCase() } });
    if (!user || !user.isActive) {
      throw new UnauthorizedException('Invalid email or password.');
    }

    const ok = await verifyPassword(input.password, user.passwordHash);
    if (!ok) {
      throw new UnauthorizedException('Invalid email or password.');
    }

    return this.issueSession(user);
  }

  async refresh(refreshToken: string) {
    const tokenHash = sha256Hex(refreshToken);
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!stored || stored.revokedAt || stored.expiresAt < new Date() || !stored.user.isActive) {
      throw new UnauthorizedException('Invalid or expired refresh token.');
    }

    // Rotate refresh token
    await this.prisma.refreshToken.update({
      where: { id: stored.id },
      data: { revokedAt: new Date() },
    });

    return this.issueSession(stored.user);
  }

  async logout(refreshToken?: string) {
    if (!refreshToken) return { success: true };
    const tokenHash = sha256Hex(refreshToken);
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return { success: true };
  }

  async requestPasswordReset(email: string) {
    const user = await this.prisma.user.findUnique({ where: { email: email.toLowerCase() } });
    // Always return success message to prevent email enumeration
    if (!user) {
      return { message: 'If an account exists for this email, reset instructions have been issued.' };
    }

    const rawToken = generateOpaqueToken(24);
    await this.prisma.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash: sha256Hex(rawToken),
        expiresAt: new Date(Date.now() + 30 * 60 * 1000),
      },
    });

    // External email provider placeholder: in dev/console mode we expose preview token only outside prod
    return {
      message: 'If an account exists for this email, reset instructions have been issued.',
      ...(process.env.NODE_ENV !== 'production' ? { devResetToken: rawToken } : {}),
    };
  }

  async confirmPasswordReset(token: string, newPassword: string) {
    const tokenHash = sha256Hex(token);
    const record = await this.prisma.passwordResetToken.findUnique({ where: { tokenHash } });
    if (!record || record.usedAt || record.expiresAt < new Date()) {
      throw new BadRequestException('Invalid or expired password reset token.');
    }

    const passwordHash = await hashPassword(newPassword);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: record.userId }, data: { passwordHash } });
      await tx.passwordResetToken.update({ where: { id: record.id }, data: { usedAt: new Date() } });
      await tx.refreshToken.updateMany({
        where: { userId: record.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    });

    return { message: 'Password updated successfully. Please log in again.' };
  }

  async getMe(authUser: AuthUser) {
    const user = await this.prisma.user.findUnique({
      where: { id: authUser.sub },
      select: {
        id: true,
        email: true,
        fullName: true,
        phone: true,
        role: true,
        isVerified: true,
        createdAt: true,
        driverProfile: { include: { vehicles: true } },
        walletAccount: true,
        orgMemberships: { include: { organization: true } },
      },
    });
    if (!user) throw new UnauthorizedException('User not found.');
    return user;
  }
}
