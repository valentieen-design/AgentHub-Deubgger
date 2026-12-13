import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { HealthController } from './health.controller';
import { PlatformController } from './platform.controller';
import { ProjectsController } from '../projects/projects.controller';
import { DiagnosticRunsController } from '../projects/diagnostic-runs.controller';
import { RepositoryConnectionsController } from '../projects/repository-connections.controller';
import { OidcAuthGuard } from '../auth/oidc-auth.guard';

@Module({
  imports: [DatabaseModule],
  controllers: [HealthController, PlatformController, ProjectsController, DiagnosticRunsController, RepositoryConnectionsController],
  providers: [OidcAuthGuard],
})
export class AppModule {}
