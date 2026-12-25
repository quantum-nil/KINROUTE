import { Controller, Get } from '@nestjs/common';
import { PrismaService } from '../infrastructure/prisma/prisma.service';
import { RedisService } from '../infrastructure/redis/redis.service';

@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  @Get()
  async check() {
    let dbOk = false;
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      dbOk = true;
    } catch {
      dbOk = false;
    }
    const redisOk = await this.redis.isHealthy();

    return {
      service: 'kinroute-api',
      status: dbOk && redisOk ? 'ok' : 'degraded',
      timestamp: new Date().toISOString(),
      dependencies: {
        postgresql: dbOk ? 'up' : 'down',
        redis: redisOk ? 'up' : 'down',
      },
      externalProviders: {
        maps: process.env.MAPS_PROVIDER || 'haversine_fallback',
        payments: process.env.PAYMENT_PROVIDER || 'sandbox',
        email: process.env.EMAIL_PROVIDER || 'console',
        ai: process.env.AI_PROVIDER || 'rule_based',
      },
    };
  }
}
