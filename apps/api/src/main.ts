import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './modules/app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bodyParser: false, cors: { origin: process.env.CORS_ORIGIN?.split(',') ?? ['http://localhost:3000'], credentials: true } });
  const express = require('express') as { json(options: { limit: string }): unknown };
  app.getHttpAdapter().getInstance().use(express.json({ limit: '2mb' }));
  app.setGlobalPrefix('v1');
  app.enableShutdownHooks();
  const port = Number(process.env.PORT ?? 4000);
  await app.listen(port, '0.0.0.0');
  process.stdout.write(`AgentHub API listening on ${port}\n`);
}

void bootstrap();
