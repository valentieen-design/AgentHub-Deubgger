import { Controller, Get } from '@nestjs/common';

const specialistRoles = ['supervisor','architect','research','frontend-engineer','backend-engineer','database-engineer','debugging-specialist','low-level-binary','hardware-firmware','cryptography-security','devops-platform','qa-verification','performance','reverse-engineering','autonomy-operator','documentation'] as const;

@Controller('platform')
export class PlatformController {
  @Get('capabilities')
  capabilities() {
    return {
      product: 'AgentHub Ω — TITAN',
      status: 'foundation',
      diagnosticDimensions: ['D1 source/repository','D2 syntax/grammar','D3 semantics/types','D4 control/data flow','D5 runtime','D6 concurrency/distribution','D7 memory/resources','D8 binary/ABI/instructions','D9 hardware/firmware','D10 cryptography','D11 clock/temporal','D12 infrastructure/security'],
      specialistRoles,
      executionPolicy: { default: 'advisory', untrustedCode: 'isolated-worker-required', externalWrites: 'approval-required', productionDeployments: 'disabled' }
    };
  }
}
