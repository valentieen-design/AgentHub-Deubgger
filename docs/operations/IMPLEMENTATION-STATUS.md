# Implementation status

## Implemented in the foundation branch
- Next.js/React console shell and initial responsive navigation/dashboard.
- NestJS API bootstrap with liveness and dependency readiness endpoints.
- PostgreSQL connection pool, health check and transaction-safe tenant context helper.
- Migration runner with advisory locking, checksums and transactional migration execution. Migrations have not yet been run against a provisioned database.
- OIDC JWT verification using remote JWKS, issuer/audience/expiry checks and fail-closed configuration.
- Tenant-scoped project list/create endpoints with membership and role checks.
- Diagnostic-run create/list/detail/cancel API. Run creation and durable queue insertion share one database transaction; cancellation updates the run, cancels queued/leased work and records an audit event.
- PostgreSQL row-level security policies for tenant-owned records.
- Typed run-event and diagnostic contracts.
- Sixteen specialist role definitions; these are role definitions, not executing agents.
- D1–D12 capability registry contract; all entries remain experimental until real adapters and conformance tests exist.
- Workflow run state machine.
- PostgreSQL-backed durable work queue with tenant-scoped jobs, atomic `FOR UPDATE SKIP LOCKED` claims, bounded leases, lease renewal, lease-token completion, retry scheduling, cancellation and dead-letter handling. Diagnostic run creation enqueues its work item in the same database transaction.
- Repair acceptance gate requiring reproduction, tests, security checks, independent verifier, patch hash and pinned source revision.
- Tenant/autonomy policy evaluator with deny-by-default boundaries.
- APEX modality registry and test-definition contracts; modality runners are not implemented.
- CI workflow for typecheck, tests and build.

## Not implemented / not production-ready
- User, tenant and membership provisioning lifecycle; invitation and role administration.
- GitHub/GitLab OAuth, repository installation, webhook signature verification and repository sync.
- Long-running worker daemon/pool, process isolation, heartbeats, execution adapters and end-to-end run executor. The queue primitives exist, but no worker is consuming jobs yet.
- Model gateway, model-provider integrations and actual autonomous agent execution.
- Real language/runtime debugger adapters and sandbox provisioning.
- APEX modality execution engines and MAML integration. The exact MAML source specification is still required before its internals can be implemented accurately.
- Evidence object storage, streaming/event transport and approvals UI.
- Complete operational console, settings, organization management and agent-specific chat experiences.
- Production infrastructure, deployment, secrets integration, load/soak testing, disaster recovery and security review.

Do not expose planned capabilities as available product features until implementation and acceptance tests pass. A green CI run validates only the code paths covered by the current workflow; it does not establish production readiness.
