import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { createOrgMemberSchema } from '@kinroute/shared';
import { PrismaService } from '../infrastructure/prisma/prisma.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';

@Controller('organizations')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ORG_ADMIN, UserRole.ADMIN)
export class OrganizationsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('me')
  async getMyOrg(@CurrentUser() user: AuthUser) {
    const memberships = await this.prisma.organizationMember.findMany({
      where: { userId: user.sub },
      include: {
        organization: {
          include: {
            members: { include: { user: { select: { id: true, email: true, fullName: true, role: true } } } },
            rides: { orderBy: { departureTime: 'desc' }, take: 20 },
          },
        },
      },
    });
    return memberships.map((m) => m.organization);
  }

  @Post('members')
  async addMember(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(createOrgMemberSchema)) body: { email: string; role: 'MEMBER' | 'ORG_ADMIN' },
  ) {
    const adminMembership = await this.prisma.organizationMember.findFirst({
      where: { userId: user.sub, orgRole: 'ORG_ADMIN' },
    });
    if (!adminMembership) {
      return { error: 'No organization found for this ORG_ADMIN account.' };
    }
    const targetUser = await this.prisma.user.findUnique({ where: { email: body.email.toLowerCase() } });
    if (!targetUser) {
      return { error: `No registered user found with email ${body.email}.` };
    }

    return this.prisma.organizationMember.upsert({
      where: {
        organizationId_userId: {
          organizationId: adminMembership.organizationId,
          userId: targetUser.id,
        },
      },
      create: {
        organizationId: adminMembership.organizationId,
        userId: targetUser.id,
        orgRole: body.role,
      },
      update: { orgRole: body.role },
    });
  }
}
