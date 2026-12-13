import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';

@Controller('health')
export class HealthController {
  constructor(private readonly database: DatabaseService) {}

  @Get()
  health() {
    return {
      status: 'ok',
      service: 'agenthub-api',
      version: '0.1.0',
      timestamp: new Date().toISOString(),
    };
  }

  @Get('ready')
  async readiness() {
    const database = await this.database.check();
    const checks = {
      database: database.status,
      durableOrchestrator: 'not_configured',
      workerPool: 'not_configured',
    } as const;
    const ready = database.status === 'up';
    const response = {
      status: ready ? 'degraded' : 'not_ready',
      checks,
      databaseLatencyMs: database.latencyMs ?? null,
      note: 'The API database is connected. Durable orchestration and isolated workers are not yet integrated.',
    };
    if (!ready) throw new ServiceUnavailableException(response);
    return response;
  }
}
