import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { cancelBookingSchema, checkoutHoldSchema, createHoldSchema } from '@kinroute/shared';
import { BookingsService } from './bookings.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';

@Controller('bookings')
@UseGuards(JwtAuthGuard)
export class BookingsController {
  constructor(private readonly bookingsService: BookingsService) {}

  @Post('holds')
  createHold(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(createHoldSchema)) body: any) {
    return this.bookingsService.createSeatHold(user, body);
  }

  @Get('holds/:holdId')
  getHold(@CurrentUser() user: AuthUser, @Param('holdId') holdId: string) {
    return this.bookingsService.getHold(user, holdId);
  }

  @Post('holds/:holdId/checkout')
  checkoutHold(
    @CurrentUser() user: AuthUser,
    @Param('holdId') holdId: string,
    @Body(new ZodValidationPipe(checkoutHoldSchema)) body: any,
  ) {
    return this.bookingsService.checkoutHold(user, holdId, body);
  }

  @Post(':bookingId/cancel')
  cancel(
    @CurrentUser() user: AuthUser,
    @Param('bookingId') bookingId: string,
    @Body(new ZodValidationPipe(cancelBookingSchema)) body: any,
  ) {
    return this.bookingsService.cancelBooking(user, bookingId, body?.reason);
  }

  @Get('me')
  myBookings(@CurrentUser() user: AuthUser) {
    return this.bookingsService.getMyBookings(user);
  }

  @Get(':bookingId')
  getBooking(@CurrentUser() user: AuthUser, @Param('bookingId') bookingId: string) {
    return this.bookingsService.getBookingById(user, bookingId);
  }
}
