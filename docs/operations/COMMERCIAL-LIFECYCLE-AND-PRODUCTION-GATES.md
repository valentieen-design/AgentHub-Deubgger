# Commercial lifecycle and production gates

## Current commercial state

AgentHub now has tenant plan entitlements, monthly diagnostic-run reservations, fair queue scheduling, subscription lifecycle records, a provider-event inbox, metered resource usage, and tenant-scoped invoice records.

This is a commercial control plane foundation. It is **not** an active billing service:
- no payment processor is selected or connected;
- no customer is charged;
- no prices or tax rules are configured;
- invoices created in the database are records only, not legally issued tax invoices;
- subscription transitions must be performed by a trusted operator or a future verified provider adapter;
- metered usage is recorded only when a trusted server-side producer calls the database function. It is not yet wired to every model, worker, storage or network operation.

The authenticated read-only endpoint is `GET /v1/billing`. It returns the tenant's subscription summary, current-period meter totals and the latest 20 invoice records. It always reports billing and payment processing as disabled. Tenant isolation is enforced through the API transaction context and RLS policies.

## Commercial activation sequence

1. Select a provider and document its data-processing, retention, webhook and dispute requirements.
2. Define approved plan prices, billing intervals, included quantities, overage rules, currencies, tax treatment and refund policy. The current plan limits are operational defaults, not prices.
3. Implement a provider adapter behind an internal interface. Verify webhook signatures against the raw request body, enforce timestamp/replay windows, persist provider event IDs before processing, and make all state transitions idempotent.
4. Add operator-approved subscription transitions with an audit event in the same transaction. Never let an untrusted client set a plan, status, invoice amount or payment state.
5. Connect trusted usage producers for input/output tokens, compute seconds, sandbox seconds, storage byte-hours, egress bytes and API requests. Each producer must use a stable idempotency key and reconcile against source records.
6. Implement invoice calculation from immutable usage snapshots, approved price versions and tax configuration. Persist the calculation inputs and totals before sending anything to a provider.
7. Test retries, duplicate/out-of-order webhooks, failed payments, grace periods, cancellations, refunds, plan downgrades, proration, currency and tax edge cases in provider sandbox.
8. Complete legal review of terms, privacy notice, DPA, retention, tax and invoice requirements before charging customers.

## Production gate

The repository has CI coverage for application typechecking, unit tests, PostgreSQL migrations/integration tests, production builds, Terraform validation and runner host script syntax. This is not equivalent to production operation.

Do not enable customer traffic until every applicable gate is evidenced:
- **Identity:** production startup now fails closed unless database TLS, exact HTTPS CORS origins, OIDC issuer, audience and HTTPS JWKS URL are configured. Production OIDC issuer, audience, JWKS rotation, account recovery and MFA policy must still be configured and tested.
- **Database:** managed PostgreSQL provisioned; API, migrator and worker connections require verified TLS in production (`DATABASE_SSL=true`, `WORKER_DATABASE_SSL=true`); backups and point-in-time recovery tested; migration and rollback procedures rehearsed; least-privilege API, worker and migrator roles verified.
- **Secrets:** production secret manager configured; no credentials in source, build args, logs or client bundles; rotation and revocation tested.
- **Network:** private database ingress, service egress allowlists, TLS termination, CORS allowlist, rate limits and abuse controls verified.
- **Execution plane:** dedicated hardened Linux host available; gVisor/runsc installed and version-pinned; AppArmor and seccomp enforced; cgroup v2 limits verified; network isolation and filesystem boundaries adversarially tested; runner daemon authenticated and mutually authenticated to control plane.
- **Operations:** alerting, dashboards, structured redacted logs, audit retention, incident response, on-call ownership, restore drills and capacity limits defined.
- **Security:** tenant-isolation tests, dependency and container scanning, secret scanning, threat model, penetration test and independent review completed.
- **Commercial:** provider sandbox and webhook tests pass; approved pricing/tax/legal documents are ready; customer support, refund and dispute processes are staffed.

## Zero-cost constraint

The current project constraint is to avoid paid services and integrations. Hetzner Cloud, managed production databases, payment processors, identity providers and most production observability services are not free at the required reliability level. No paid resource is provisioned by this change. A production-grade dedicated gVisor host cannot be truthfully declared operational until existing hardware is supplied or paid hosting is explicitly approved.

## Meter event contract

Call `public.record_tenant_metered_usage` only from trusted server-side producers. Supported meter codes:
- `model_input_tokens`, `model_output_tokens`
- `compute_seconds`, `sandbox_seconds`
- `storage_byte_hours`, `egress_bytes`
- `api_requests`

The function validates the event, deduplicates on `(tenant_id, idempotency_key)`, and atomically increments the UTC calendar-month aggregate. A duplicate returns `recorded=false, reason=DUPLICATE`. Do not use browser-supplied quantities as billable usage.


## Production transport guardrails implemented

Production API startup rejects missing database/OIDC/CORS configuration and non-HTTPS identity endpoints. API, migration and worker PostgreSQL pools enable certificate-verified TLS when their production TLS flags are set. The API adds a restrictive CSP and HSTS in production. The Render Blueprint declares these flags, but no Render services have been created or deployed. Edge rate limiting, WAF policy, managed secret storage, live certificate verification and deployment smoke tests remain external deployment tasks.
