import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  async onModuleInit() {
    try {
      await this.$connect();
      this.logger.log('Connected to PostgreSQL via Prisma.');
    } catch (err) {
      this.logger.warn(
        `Database connection deferred (start PostgreSQL/Docker to enable live DB queries): ${(err as Error).message}`,
      );
    }
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }

  /**
   * Acquires a row-level PostgreSQL FOR UPDATE lock on the parent Ride record
   * inside an interactive transaction so competing seat-hold / booking operations
   * on the same ride are strictly serialized (zero over-capacity bookings).
   */
  async lockRideForUpdate(tx: Omit<PrismaClient, '$connect' | '$disconnect' | '$on' | '$transaction' | '$use' | '$extends'>, rideId: string) {
    const rows = await tx.$queryRaw<Array<{ id: string; totalCapacity: number; status: string }>>`
      SELECT id, "totalCapacity", status
      FROM rides
      WHERE id = ${rideId}
      FOR UPDATE
    `;
    return rows[0] ?? null;
  }
}
