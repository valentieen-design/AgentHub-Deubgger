# API runtime hardening

## Implemented controls

- Liveness at `GET /v1/health` and `GET /v1/health/live` reports only whether the API process can answer. It does not depend on PostgreSQL.
- Readiness at `GET /v1/health/ready` returns HTTP 200 only when the configured PostgreSQL dependency answers its bounded health query. Missing or unavailable database returns HTTP 503.
- The worker is reported as a separate service. API readiness does not falsely claim that a worker is healthy.
- Production CORS requires an explicit comma-separated `CORS_ORIGIN` allowlist. Every entry must be an exact HTTPS origin. Wildcards, paths, credentials in URLs and HTTP origins are rejected. Development defaults to localhost only outside production.
- API responses receive defensive browser headers and a generated request correlation ID.
- JSON request bodies are strict and capped at 2 MiB. The server rejects invalid port configuration and fails startup when production CORS is absent or unsafe.
- Graceful shutdown hooks remain enabled.

## Deployment wiring

Use `/v1/health` for process liveness and `/v1/health/ready` for traffic readiness. Do not use readiness as a worker health check. The worker requires its own heartbeat and queue-lag monitoring before production acceptance.

Set `CORS_ORIGIN` to the exact console origin, for example `https://console.example.com`. Do not include a trailing slash or path. Multiple origins are comma-separated.

## Limits

These controls are local to the API process. They do not replace a distributed rate limiter, WAF, per-tenant usage quotas, request concurrency controls, dependency monitoring or external alert routing. The generated request ID is a correlation token, not an authenticated trace context. Production acceptance still requires live proxy, TLS, OIDC, database failover and load testing.
