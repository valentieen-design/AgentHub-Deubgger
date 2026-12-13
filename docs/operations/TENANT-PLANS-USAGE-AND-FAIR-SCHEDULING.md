# Tenant plans, usage metering and fair scheduling

## What this stage implements

- A database-backed plan catalogue with Starter, Growth, Business and Enterprise operational defaults. These are entitlement tiers, not published prices.
- A tenant plan assignment created automatically for new tenants and backfilled for existing tenants.
- Monthly UTC diagnostic-run allowance, queued-job cap, active-job concurrency cap and weighted scheduling priority.
- An append-only, idempotent usage event ledger keyed by tenant and diagnostic run.
- Atomic usage reservation in the same PostgreSQL transaction as run creation and queue insertion. Quota or queue rejection rolls back the run and queue work.
- A tenant-scoped `GET /v1/usage` endpoint for plan, current-period usage, remaining monthly allowance, queued jobs and active jobs.
- Weighted fair queue selection: among eligible tenants, the worker prefers the lowest active-jobs-to-weight ratio, then the oldest eligible work. A tenant cannot exceed its plan's active-job concurrency limit.
- Worker database role receives read-only access to plan assignment and catalogue rows. It cannot change a tenant's plan.

## Entitlement defaults

| Plan | Accepted diagnostic runs / UTC month | Queued jobs | Active jobs | Queue weight |
|---|---:|---:|---:|---:|
| Starter | 100 | 10 | 1 | 1 |
| Growth | 1,000 | 50 | 3 | 2 |
| Business | 10,000 | 200 | 10 | 4 |
| Enterprise | Unlimited | 1,000 | 50 | 8 |

These are launch engineering defaults only. They are configurable in `plan_catalog`. No prices, payment processor, tax treatment or customer contract is defined by this migration.

## Reservation semantics

A run is counted when AgentHub accepts it into the durable queue. The reservation and usage event are committed with the run and queue item. A rejected reservation returns HTTP 429 and the entire request transaction rolls back. Replaying the same run reservation is idempotent. This initial meter counts accepted diagnostic runs, not compute seconds, model tokens, storage bytes or sandbox runtime.

## Scheduling semantics

Worker claims remain atomic and use `FOR UPDATE SKIP LOCKED`. Eligible tenants are ranked by active leases divided by queue weight. Per-tenant concurrency limits are enforced at claim time. Expired leases are eligible for recovery but do not count as active leases. The scheduler does not promise a hard latency SLA and should be load-tested with multiple workers and mixed job types.

## Billing boundary

This stage does not charge customers. It establishes internal entitlements and usage evidence for a future billing adapter. Payment provider selection, webhook signature verification, invoice/tax handling, payment-failure grace periods and plan changes remain separate work. No paid API or service was added.
