import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { PlatformController } from './platform.controller';

@Module({ controllers: [HealthController, PlatformController] })
export class AppModule {}
