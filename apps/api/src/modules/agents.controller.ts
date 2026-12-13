import { Controller, Get, UseGuards } from '@nestjs/common';
import { OidcAuthGuard } from '../auth/oidc-auth.guard';
const SPECIALIST_AGENTS = [
  { id: 'supervisor', name: 'Supervisor', responsibility: 'Plan, delegate, coordinate and enforce task budgets.' },
  { id: 'architect', name: 'Architect', responsibility: 'Architecture analysis and design decisions.' },
  { id: 'research', name: 'Research', responsibility: 'Source-grounded technical research.' },
  { id: 'frontend-engineer', name: 'Frontend Engineer', responsibility: 'UI, accessibility and frontend implementation.' },
  { id: 'backend-engineer', name: 'Backend Engineer', responsibility: 'API, services and integration implementation.' },
  { id: 'database-engineer', name: 'Database Engineer', responsibility: 'Data models, migrations and query performance.' },
  { id: 'debugging-specialist', name: 'Debugging Specialist', responsibility: 'Reproduction, diagnosis and evidence correlation.' },
  { id: 'low-level-binary', name: 'Low-level and Binary', responsibility: 'Binary formats, ABI and instruction analysis.' },
  { id: 'hardware-firmware', name: 'Hardware and Firmware', responsibility: 'Emulation and explicitly supported hardware targets.' },
  { id: 'cryptography-security', name: 'Cryptography and Security', responsibility: 'Crypto misuse, security analysis and assurance boundaries.' },
  { id: 'devops-platform', name: 'DevOps and Platform', responsibility: 'Build, CI/CD, infrastructure and operations.' },
  { id: 'qa-verification', name: 'QA and Verification', responsibility: 'Independent test execution and acceptance verification.' },
  { id: 'performance', name: 'Performance', responsibility: 'Profiling, load and resource analysis.' },
  { id: 'reverse-engineering', name: 'Reverse Engineering', responsibility: 'Authorized binary and protocol inspection.' },
  { id: 'autonomy-operator', name: 'Autonomy Operator', responsibility: 'Operate approved workflows within explicit policy.' },
  { id: 'documentation', name: 'Documentation', responsibility: 'Maintain user, developer and operator documentation.' },
] as const;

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
