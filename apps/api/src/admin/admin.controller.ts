import { Controller, Get, UseGuards } from '@nestjs/common';
import { BookingStatus, UserRole } from '@prisma/client';
import { PrismaService } from '../infrastructure/prisma/prisma.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';

@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class AdminController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('overview')
  async overview() {
    const [users, drivers, pendingDrivers, rides, confirmedBookings, cancelledBookings, openAlerts] =
      await Promise.all([
        this.prisma.user.count(),
        this.prisma.driverProfile.count(),
        this.prisma.driverProfile.count({ where: { isApproved: false } }),
        this.prisma.ride.count(),
        this.prisma.booking.count({ where: { status: BookingStatus.CONFIRMED } }),
        this.prisma.booking.count({ where: { status: BookingStatus.CANCELLED } }),
        this.prisma.aiOpsAlert.count({ where: { status: 'OPEN' } }),
      ]);

    return {
      metrics: {
        users,
        drivers,
        pendingDrivers,
        rides,
        confirmedBookings,
        cancelledBookings,
        openAlerts,
      },
      generatedAt: new Date().toISOString(),
    };
  }

  @Get('drivers')
  listDrivers() {
    return this.prisma.driverProfile.findMany({
      include: {
        user: { select: { id: true, fullName: true, email: true, phone: true } },
        vehicles: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  @Get('audit-logs')
  listAuditLogs() {
    return this.prisma.auditLog.findMany({
      include: { actor: { select: { email: true, fullName: true, role: true } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }
}
