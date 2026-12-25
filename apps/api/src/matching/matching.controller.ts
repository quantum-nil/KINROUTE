import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { matchRequestSchema } from '@kinroute/shared';
import { MatchingService } from './matching.service';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';

@Controller('matching')
@UseGuards(JwtAuthGuard, RolesGuard)
export class MatchingController {
  constructor(private readonly matchingService: MatchingService) {}

  @Post('candidates')
  findCandidates(@Body(new ZodValidationPipe(matchRequestSchema)) body: any) {
    return this.matchingService.findNearbyDrivers(body);
  }

  @Post('batch-assign')
  @Roles(UserRole.ADMIN)
  batchAssign(@Body() body: { costMatrix: number[][] }) {
    return this.matchingService.runBatchAssignment(body.costMatrix || []);
  }
}
