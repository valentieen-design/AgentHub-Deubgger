import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './modules/app.module';

function configuredCorsOrigins(): string[] {
  const production = process.env.NODE_ENV === 'production';
  const raw = process.env.CORS_ORIGIN ?? (production ? '' : 'http://localhost:3000');
  const origins = raw.split(',').map((value) => value.trim()).filter(Boolean);
  if (origins.length === 0) throw new Error('CORS_ORIGIN_REQUIRED');
  for (const origin of origins) {
    let parsed: URL;
    try { parsed = new URL(origin); } catch { throw new Error('CORS_ORIGIN_INVALID'); }
    if (parsed.origin !== origin || parsed.username || parsed.password || origin === '*') {
      throw new Error('CORS_ORIGIN_MUST_BE_AN_EXACT_ORIGIN');
    }
    if (production && parsed.protocol !== 'https:') {
      throw new Error('PRODUCTION_CORS_ORIGINS_MUST_USE_HTTPS');
    }
  }
  return [...new Set(origins)];
}

function validateProductionConfiguration(): void {
  if (process.env.NODE_ENV !== 'production') return;
  const required = ['DATABASE_URL','DATABASE_SSL','OIDC_ISSUER','OIDC_AUDIENCE','OIDC_JWKS_URL','CORS_ORIGIN'];
  const missing = required.filter((key) => !process.env[key]?.trim());
  if (missing.length) throw new Error('PRODUCTION_CONFIGURATION_MISSING:' + missing.join(','));
  if (process.env.DATABASE_SSL !== 'true') throw new Error('PRODUCTION_DATABASE_TLS_REQUIRED');
  for (const key of ['OIDC_ISSUER','OIDC_JWKS_URL']) {
    const value = new URL(process.env[key]!);
    if (value.protocol !== 'https:') throw new Error('PRODUCTION_IDENTITY_URL_MUST_USE_HTTPS:' + key);
  }
}

async function bootstrap() {
  validateProductionConfiguration();
  const corsOrigins = configuredCorsOrigins();
  const app = await NestFactory.create(AppModule, {
    bodyParser: false,
    cors: { origin: corsOrigins, credentials: true, methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'], allowedHeaders: ['Authorization', 'Content-Type', 'Last-Event-ID', 'X-Request-ID'] },
  });
  app.use((_request: unknown, response: { setHeader(name: string, value: string): void }, next: () => void) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    response.setHeader('Content-Security-Policy', "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
    if (process.env.NODE_ENV === 'production') response.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Request-ID', randomUUID());
    next();
  });
  const express = require('express') as { json(options: { limit: string; strict: boolean; type: string }): unknown };
  app.getHttpAdapter().getInstance().use(express.json({ limit: '2mb', strict: true, type: 'application/json' }));
  app.setGlobalPrefix('v1');
  app.enableShutdownHooks();
  const port = Number(process.env.PORT ?? 4000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT_INVALID');
  await app.listen(port, '0.0.0.0');
  process.stdout.write(`AgentHub API listening on ${port}\n`);
}

void bootstrap().catch((error: unknown) => {
  process.stderr.write(`AgentHub API startup failed: ${error instanceof Error ? error.message : 'UNKNOWN_ERROR'}\n`);
  process.exitCode = 1;
});
