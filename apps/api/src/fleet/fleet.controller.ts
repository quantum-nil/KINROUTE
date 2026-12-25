import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { createVehicleSchema, driverLocationUpdateSchema } from '@kinroute/shared';
import { FleetService } from './fleet.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';

@Controller('fleet')
@UseGuards(JwtAuthGuard, RolesGuard)
export class FleetController {
  constructor(private readonly fleetService: FleetService) {}

  @Get('profile')
  @Roles(UserRole.DRIVER, UserRole.ADMIN)
  getProfile(@CurrentUser() user: AuthUser) {
    return this.fleetService.getOrCreateDriverProfile(user.sub);
  }

  @Post('vehicles')
  @Roles(UserRole.DRIVER)
  addVehicle(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(createVehicleSchema)) body: any) {
    return this.fleetService.addVehicle(user.sub, body);
  }

  @Get('vehicles')
  @Roles(UserRole.DRIVER, UserRole.ADMIN)
  listVehicles(@CurrentUser() user: AuthUser) {
    return this.fleetService.listVehicles(user.sub);
  }

  @Patch('online')
  @Roles(UserRole.DRIVER)
  setOnline(@CurrentUser() user: AuthUser, @Body() body: { isOnline: boolean }) {
    return this.fleetService.setOnlineStatus(user.sub, Boolean(body?.isOnline));
  }

  @Post('location')
  @Roles(UserRole.DRIVER)
  updateLocation(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(driverLocationUpdateSchema)) body: any,
  ) {
    return this.fleetService.updateLocation(user.sub, body);
  }

  @Patch('drivers/:driverProfileId/approval')
  @Roles(UserRole.ADMIN)
  approveDriver(
    @Param('driverProfileId') driverProfileId: string,
    @CurrentUser() admin: AuthUser,
    @Body() body: { isApproved: boolean },
  ) {
    return this.fleetService.approveDriver(driverProfileId, admin.sub, Boolean(body?.isApproved));
  }
}
