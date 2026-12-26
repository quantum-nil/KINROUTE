import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Post,
  UseGuards,
} from '@nestjs/common';
import { LedgerEntryType, UserRole } from '@prisma/client';
import { PrismaService } from '../infrastructure/prisma/prisma.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { generateOpaqueToken } from '../common/utils/crypto';
import { isProduction } from '../common/config/env';
import { toDecimal } from '../common/utils/money';

@Controller('payments')
@UseGuards(JwtAuthGuard, RolesGuard)
export class PaymentsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('wallet')
  async getMyWallet(@CurrentUser() user: AuthUser) {
    const wallet = await this.prisma.walletAccount.upsert({
      where: { userId: user.sub },
      create: { userId: user.sub, balance: 0, currency: process.env.DEFAULT_CURRENCY || 'INR' },
      update: {},
      include: {
        ledgerEntries: { orderBy: { createdAt: 'desc' }, take: 25 },
      },
    });
    return wallet;
  }

  /**
   * Sandbox top-up endpoint for testing wallet payments without external keys.
   * Disabled in production unless explicitly allowed.
   */
  @Post('wallet/topup')
  async sandboxTopup(@CurrentUser() user: AuthUser, @Body() body: { amount: number }) {
    if (isProduction()) {
      throw new ForbiddenException('Sandbox wallet top-up is disabled in production.');
    }
    const rawAmount = Number(body?.amount);
    if (!Number.isFinite(rawAmount) || rawAmount <= 0 || rawAmount > 50000) {
      throw new BadRequestException('Top-up amount must be between 1 and 50,000.');
    }
    const amount = toDecimal(rawAmount);
    return this.prisma.$transaction(async (tx) => {
      const wallet = await tx.walletAccount.upsert({
        where: { userId: user.sub },
        create: { userId: user.sub, balance: amount, currency: process.env.DEFAULT_CURRENCY || 'INR' },
        update: { balance: { increment: amount } },
      });
      const txId = `topup_${generateOpaqueToken(8)}`;
      await tx.ledgerEntry.createMany({
        data: [
          {
            transactionId: txId,
            accountCode: 'SANDBOX_FUNDING',
            entryType: LedgerEntryType.DEBIT,
            amount,
            currency: wallet.currency,
            description: 'Sandbox wallet top-up',
          },
          {
            transactionId: txId,
            accountCode: 'WALLET',
            walletId: wallet.id,
            entryType: LedgerEntryType.CREDIT,
            amount,
            currency: wallet.currency,
            description: 'Sandbox wallet credit',
          },
        ],
      });
      return wallet;
    });
  }

  /**
   * Double-entry ledger reconciliation check (Admin only):
   * Verifies SUM(DEBIT) === SUM(CREDIT) across all immutable ledger entries.
   */
  @Get('reconciliation')
  @Roles(UserRole.ADMIN)
  async reconcileLedger() {
    const entries = await this.prisma.ledgerEntry.groupBy({
      by: ['entryType'],
      _sum: { amount: true },
      _count: { id: true },
    });

    const debits = Number(Number(entries.find((e) => e.entryType === LedgerEntryType.DEBIT)?._sum.amount ?? 0).toFixed(2));
    const credits = Number(Number(entries.find((e) => e.entryType === LedgerEntryType.CREDIT)?._sum.amount ?? 0).toFixed(2));
    const imbalance = Number(Math.abs(debits - credits).toFixed(2));

    return {
      balanced: imbalance < 0.01,
      totalDebits: debits,
      totalCredits: credits,
      imbalance,
      currency: process.env.DEFAULT_CURRENCY || 'INR',
      checkedAt: new Date().toISOString(),
    };
  }
}
