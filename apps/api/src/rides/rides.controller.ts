import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { RideStatus, UserRole } from '@prisma/client';
import { createRideSchema, searchRidesSchema } from '@kinroute/shared';
import { RidesService } from './rides.service';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';

@Controller('rides')
export class RidesController {
  constructor(private readonly ridesService: RidesService) {}

  // Public journey search (IRCTC-style)
  @Get('search')
  search(@Query(new ZodValidationPipe(searchRidesSchema)) query: any) {
    return this.ridesService.searchRides(query);
  }

  // Public live segment-wise seat availability
  @Get(':rideId/availability')
  availability(
    @Param('rideId') rideId: string,
    @Query('pickupStopId') pickupStopId?: string,
    @Query('dropoffStopId') dropoffStopId?: string,
  ) {
    return this.ridesService.getRideAvailability(rideId, pickupStopId, dropoffStopId);
  }

  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.DRIVER, UserRole.ADMIN)
  create(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(createRideSchema)) body: any) {
    return this.ridesService.createRide(user, body);
  }

  @Get('driver/me')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.DRIVER, UserRole.ADMIN)
  myDriverRides(@CurrentUser() user: AuthUser) {
    return this.ridesService.getDriverRides(user);
  }

  @Patch(':rideId/status')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.DRIVER, UserRole.ADMIN)
  updateStatus(
    @CurrentUser() user: AuthUser,
    @Param('rideId') rideId: string,
    @Body() body: { status: RideStatus },
  ) {
    return this.ridesService.updateRideStatus(user, rideId, body.status);
  }
}
