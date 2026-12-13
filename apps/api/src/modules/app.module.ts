import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { HealthController } from './health.controller';
import { PlatformController } from './platform.controller';
import { ProjectsController } from '../projects/projects.controller';
import { DiagnosticRunsController } from '../projects/diagnostic-runs.controller';
import { RepositoryConnectionsController } from '../projects/repository-connections.controller';
import { OidcAuthGuard } from '../auth/oidc-auth.guard';
import { GovernanceController } from './governance.controller';
import { GovernanceApprovalsController } from './governance-approvals.controller';
import { AgentsController } from './agents.controller';
import { UsageController } from './usage.controller';
import { BillingController } from './billing.controller';

@Module({
  imports: [DatabaseModule],
  controllers: [HealthController, PlatformController, ProjectsController, DiagnosticRunsController, RepositoryConnectionsController, GovernanceController, GovernanceApprovalsController, AgentsController, UsageController, BillingController],
  providers: [OidcAuthGuard],
})
export class AppModule {}
