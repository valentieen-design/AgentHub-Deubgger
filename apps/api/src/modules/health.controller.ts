import { Controller, Get } from '@nestjs/common';

@Controller('health')
export class HealthController {
  @Get()
  health() { return { status: 'ok', service: 'agenthub-api', version: '0.1.0', timestamp: new Date().toISOString() }; }

  @Get('ready')
  readiness() { return { status: 'not_ready', checks: { database: 'not_configured', queue: 'not_configured', workerPool: 'not_configured' } }; }
}
