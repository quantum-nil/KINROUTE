import { Body, Controller, Get, NotFoundException, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { AiAlertSeverity, AiAlertStatus, LedgerEntryType, SeatHoldStatus, UserRole } from '@prisma/client';
import { aiAlertDecisionSchema } from '@kinroute/shared';
import { PrismaService } from '../infrastructure/prisma/prisma.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';

/**
 * Accountable AI Operations Agent (Human-in-the-Loop):
 *  - Detects operational anomalies from real database metrics
 *  - Records structured evidence + explainable recommendation
 *  - Requires explicit human Admin approval before any consequential action
 *  - Logs every decision in immutable AuditLog
 */
@Controller('ai-ops')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class AiOpsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('alerts')
  listAlerts() {
    return this.prisma.aiOpsAlert.findMany({
      include: { reviewer: { select: { id: true, fullName: true, email: true } } },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  @Post('scan')
  async runOperationalScan() {
    const createdAlerts = [];
    const now = new Date();

    // 1. Check expired-but-uncollected seat holds (worker lag indicator)
    const staleHolds = await this.prisma.seatHold.count({
      where: { status: SeatHoldStatus.ACTIVE, expiresAt: { lte: now } },
    });
    if (staleHolds > 0) {
      createdAlerts.push(
        await this.prisma.aiOpsAlert.create({
          data: {
            category: 'HOLD_SPIKE',
            severity: staleHolds > 10 ? AiAlertSeverity.HIGH : AiAlertSeverity.MEDIUM,
            summary: `${staleHolds} expired seat hold(s) still marked ACTIVE.`,
            evidence: { staleHoldsCount: staleHolds, checkedAt: now.toISOString() },
            recommendation:
              'Run hold-expiry sweep job and inspect BullMQ/Redis queue health. Availability queries already exclude expired holds automatically.',
          },
        }),
      );
    }

    // 2. Check double-entry ledger balance integrity
    const ledger = await this.prisma.ledgerEntry.groupBy({
      by: ['entryType'],
      _sum: { amount: true },
    });
    const debits = Number(ledger.find((e) => e.entryType === LedgerEntryType.DEBIT)?._sum.amount ?? 0);
    const credits = Number(ledger.find((e) => e.entryType === LedgerEntryType.CREDIT)?._sum.amount ?? 0);
    const diff = Math.abs(debits - credits);
    if (diff >= 0.01) {
      createdAlerts.push(
        await this.prisma.aiOpsAlert.create({
          data: {
            category: 'RECONCILIATION',
            severity: AiAlertSeverity.CRITICAL,
            summary: `Double-entry ledger imbalance detected: ${diff.toFixed(2)}.`,
            evidence: { totalDebits: debits, totalCredits: credits, imbalance: diff },
            recommendation:
              'Pause automated payouts and escalate to finance admin immediately for manual ledger reconciliation.',
          },
        }),
      );
    }

    // 3. Check stale online drivers (no GPS fix in > 10 minutes)
    const staleDrivers = await this.prisma.driverProfile.count({
      where: {
        isOnline: true,
        OR: [{ lastLocationAt: null }, { lastLocationAt: { lt: new Date(now.getTime() - 10 * 60 * 1000) } }],
      },
    });
    if (staleDrivers > 0) {
      createdAlerts.push(
        await this.prisma.aiOpsAlert.create({
          data: {
            category: 'STALE_GPS',
            severity: AiAlertSeverity.LOW,
            summary: `${staleDrivers} online driver(s) have stale GPS (>10 min old).`,
            evidence: { staleDriversCount: staleDrivers, thresholdMinutes: 10 },
            recommendation:
              'Notify affected drivers to verify location permissions or auto-mark offline after grace window.',
          },
        }),
      );
    }

    return {
      scannedAt: now.toISOString(),
      alertsGenerated: createdAlerts.length,
      alerts: createdAlerts,
      mode: process.env.AI_PROVIDER || 'rule_based',
    };
  }

  @Patch('alerts/:alertId/decision')
  async reviewAlert(
    @Param('alertId') alertId: string,
    @CurrentUser() admin: AuthUser,
    @Body(new ZodValidationPipe(aiAlertDecisionSchema)) body: { decision: AiAlertStatus; note?: string },
  ) {
    const alert = await this.prisma.aiOpsAlert.findUnique({ where: { id: alertId } });
    if (!alert) throw new NotFoundException('Alert not found.');

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.aiOpsAlert.update({
        where: { id: alertId },
        data: {
          status: body.decision,
          reviewNote: body.note,
          reviewedById: admin.sub,
          reviewedAt: new Date(),
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: admin.sub,
          action: `AI_ALERT_${body.decision}`,
          entityType: 'AiOpsAlert',
          entityId: alertId,
          metadata: { note: body.note, category: alert.category },
        },
      });
      return updated;
    });
  }
}
