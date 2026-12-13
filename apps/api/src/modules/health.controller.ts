import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';

@Controller('health')
export class HealthController {
  constructor(private readonly database: DatabaseService) {}

  // Liveness must not depend on downstream services. It only confirms this
  // process can answer requests; the platform may restart it if this fails.
  @Get()
  health() {
    return this.liveness();
  }

  @Get('live')
  live() {
    return this.liveness();
  }

  // Readiness is stricter than liveness. The API only receives traffic when
  // its required database is reachable. The worker is a separate deployment
  // unit and is deliberately not inferred from this API process.
  @Get('ready')
  async readiness() {
    const database = await this.database.check();
    if (database.status !== 'up') {
      throw new ServiceUnavailableException({
        status: 'not_ready',
        service: 'agenthub-api',
        checks: { database: database.status },
        databaseLatencyMs: database.latencyMs ?? null,
      });
    }
    return {
      status: 'ready',
      service: 'agenthub-api',
      checks: { api: 'up', database: 'up', worker: 'separate_service' },
      databaseLatencyMs: database.latencyMs ?? null,
      timestamp: new Date().toISOString(),
    };
  }

  private liveness() {
    return {
      status: 'ok',
      service: 'agenthub-api',
      version: '0.1.0',
      timestamp: new Date().toISOString(),
    };
  }
}
