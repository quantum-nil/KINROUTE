import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';

@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  public readonly client: Redis;

  constructor() {
    const url = process.env.REDIS_URL || 'redis://localhost:6379';
    this.client = new Redis(url, {
      lazyConnect: true,
      maxRetriesPerRequest: 2,
      retryStrategy: (times) => (times > 3 ? null : Math.min(times * 200, 1000)),
    });
    this.client.on('error', (err) => {
      this.logger.warn(`Redis unavailable (ephemeral cache degraded): ${err.message}`);
    });
  }

  async isHealthy(): Promise<boolean> {
    try {
      if (this.client.status === 'wait') {
        await this.client.connect();
      }
      const pong = await this.client.ping();
      return pong === 'PONG';
    } catch {
      return false;
    }
  }

  async setDriverLocationCache(driverId: string, payload: Record<string, unknown>, ttlSeconds = 120) {
    try {
      await this.client.set(`driver:loc:${driverId}`, JSON.stringify(payload), 'EX', ttlSeconds);
    } catch {
      // Ephemeral cache failure must never block authoritative DB writes
    }
  }

  async getDriverLocationCache(driverId: string): Promise<Record<string, unknown> | null> {
    try {
      const raw = await this.client.get(`driver:loc:${driverId}`);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  async onModuleDestroy() {
    try {
      await this.client.quit();
    } catch {
      this.client.disconnect();
    }
  }
}
