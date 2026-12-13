import { Controller, Get, UseGuards } from '@nestjs/common';
import { OidcAuthGuard } from '../auth/oidc-auth.guard';
import { SPECIALIST_AGENTS } from '../../../../services/agent-runtime/agents/registry';

@Controller('agents')
@UseGuards(OidcAuthGuard)
export class AgentsController {
  @Get('catalog')
  catalog() {
    return {
      agents: SPECIALIST_AGENTS.map((agent) => ({
        ...agent,
        availability: 'defined',
        execution: 'not_connected',
      })),
      runtime: {
        status: 'not_configured',
        modelProvider: 'not_connected',
        executionEnabled: false,
        limitation: 'Agent roles are catalogued, but model gateway, orchestration and tool mediation are not yet deployed.',
      },
    };
  }
}
