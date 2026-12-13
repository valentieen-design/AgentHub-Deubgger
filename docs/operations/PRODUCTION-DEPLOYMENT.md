# Production deployment runbook

## Current deployment state

The Render Blueprint is in `render.yaml` on the foundation branch. It defines the console, API, background worker and PostgreSQL database in Frankfurt. The first Render Blueprint planning request reached the account but returned `need_payment_info` for all four resources. No infrastructure was created and no deploy was started.

The Blueprint is deliberately configured with automatic sync disabled. Review every proposed resource and cost before approving the first sync. Do not enable production traffic until the acceptance gates below pass.

## Secrets and identities

Never use the Render database owner credential as the worker credential.

1. Provision the Render Postgres database through the approved Blueprint sync.
2. Connect to the database as its owner/admin using the Render Dashboard's internal connection details.
3. Run `database/bootstrap/worker-role.sql` once against database `agenthub`. It creates a dedicated `agenthub_worker` login with BYPASSRLS and a connection limit, prompts for its password inside psql, and grants only the worker's required table operations.
4. Set `WORKER_DATABASE_URL` on `agenthub-worker` using that role and the database's internal hostname. Use TLS as required by Render. Do not copy the API or migration URL into this setting.
5. Set the API OIDC values: `OIDC_ISSUER`, `OIDC_JWKS_URL`, and the agreed `OIDC_AUDIENCE`.
6. Set the console's `NEXT_PUBLIC_OIDC_AUTHORITY` and `NEXT_PUBLIC_OIDC_CLIENT_ID`. Register the deployed console callback URL with the identity provider. Ensure the IdP issues the configured tenant claim and the audience expected by the API.
7. Install the GitHub App on the intended repositories. Set `GITHUB_APP_ID` and `GITHUB_APP_PRIVATE_KEY` on the worker only. Verify the App has only the repository permissions required for metadata and contents reads.
8. Configure model-provider variables on the worker only if evidence-only specialist analysis is wanted. Keep the provider key server-side. Set explicit provider quotas and alerts before enabling it.

The Blueprint uses `sync: false` for secrets. Enter those values through Render's service Environment pages. Never commit them to Git or send them in chat.

## Migration and startup

The API service has a pre-deploy migration command. Review the migration plan and take a database backup before the first production migration. Verify the migration ledger and checksums after deploy. Migrations 0007–0010 add evidence payload integrity, atomic approval consumption, the approved sandbox queue contract and exact-intent approval retry semantics. All ten migrations now run in ephemeral PostgreSQL 16 in CI, including concurrency, replay, audit and tenant-RLS tests. This is not a production migration. Back up the provisioned database, review the migration diff and run the ordered migrations before deploying the matching API/worker builds. Then run the worker-role bootstrap so it can execute the narrowly scoped approval-consumption function. The worker must not start until its restricted role has been provisioned and tested.

Do not configure AGENTHUB_SANDBOX_URL, AGENTHUB_SANDBOX_TOKEN, AGENTHUB_SANDBOX_ATTESTATION_KEY, AGENTHUB_SANDBOX_IMAGE_DIGEST or AGENTHUB_SANDBOX_ARTIFACT_HOSTS until an independently hosted hardened runner exists and has passed its own security acceptance. Keep the remote sandbox adapter unconfigured in the meantime; it fails closed.

## Acceptance gates

Do not declare production ready until all gates are evidenced:

- **Infrastructure:** all four resources exist in the intended workspace/region; private database connectivity works; backups and restore procedure are verified.
- **Identity:** valid OIDC token accepted; wrong issuer, audience, signature, expiry and missing tenant claim rejected; tenant/user membership provisioned through an approved process.
- **Tenant isolation:** cross-tenant reads and writes fail at API and database boundaries; worker's table grants are limited to its required tables; no API credential is present in worker environment.
- **GitHub:** installation token issuance works; pinned SHA is enforced; repository reads stay within installation permissions; no repository scripts are executed.
- **Queue lifecycle:** create a diagnostic run; verify atomic queue insertion, claim, lease renewal, execution, evidence persistence, completion event, tenant-scoped evidence retrieval, cancellation, retry and dead-letter behavior. Verify SSE delivery, Last-Event-ID resume, disconnect cleanup, proxy timeouts and reconnect behavior under concurrent clients.
- **Model provider:** when enabled, verify bounded specialist execution, timeout and provider failure handling, no secret leakage, cost ceilings and deterministic diagnostic outcome independence.
- **Web console:** sign-in, callback, session renewal/expiry, API requests, project creation, repository connection and diagnostic timeline all work against deployed URLs.
- **Reliability:** restart API and worker during queued and leased jobs; verify no duplicate completion and safe retry; test database interruption and recovery.
- **Security:** dependency and container scans, secret scanning, penetration test, rate limits, request-size limits, audit review, backup restore and incident runbooks.
- **Observability:** structured logs, service health, queue age/depth, worker heartbeat, failure rates, database saturation and alert routing are configured and tested.

## Known blockers

- Render workspace has no payment information configured. Initial Blueprint planning returned `need_payment_info`; resources do not exist yet.
- OIDC issuer/client details, GitHub App credentials, worker database role password and model-provider credentials must be configured by the owner in the relevant secret stores.
- The repository now contains an approved sandbox API/queue/worker dispatch path, a remote runner client and HMAC attestation verifier. The independently hosted sandbox daemon is not implemented or configured; no untrusted code has been executed. Do not enable sandbox execution until the runner contract is independently implemented and adversarially tested.
- Approval consumption is enforced by the sandbox dispatch client and bound to the exact run, bundle digest, operation and execution digest. Repository-write and patch executors do not exist; their approval actions remain unavailable for mutation.
- D9–D12, sandbox execution, approval-grant consumption, APEX modality runners, MAML integration, external evidence object storage, cryptographic evidence signing, streaming, live end-to-end tests, load tests and disaster-recovery acceptance remain open. D4–D8 are implemented as bounded static diagnostics and have passed the repository CI typecheck, unit-test and build workflow; they are not substitutes for dynamic security or accessibility testing.


## Repository-side diagnostic coverage
The current worker executes bounded static checks against the pinned Git commit:
- **D4:** common exposed-secret patterns; raw values are excluded from findings.
- **D5:** package-manager pin and lockfile consistency.
- **D6:** GitHub Actions and Dockerfile hardening heuristics.
- **D7:** selected runtime security and injection patterns.
- **D8:** JSX accessibility semantics using the TypeScript AST.

These checks are advisory where indicated and include explicit limitations in their evidence. They do not run project code, install dependencies, contact registries or replace dedicated scanners and browser/assistive-technology testing.

Evidence payload retrieval verifies the SHA-256 digest of the exact stored serialized payload. This detects accidental or partial payload corruption relative to the separately stored digest. It is not a cryptographic signature, external attestation or protection against an attacker able to alter both payload and digest in the database.


## Diagnostic event streaming
The API exposes polling-backed SSE at `/projects/:projectId/runs/:runId/stream`. The endpoint requires the normal OIDC guard and tenant membership. It verifies the run and optional `Last-Event-ID` cursor before opening the stream. Polling is bounded to 100 events per query and a 250 ms–30 s interval range (default 1 s). Validate proxy idle timeouts, reconnect behavior, concurrent connection limits and query load before production use. This is not a database changefeed and may have polling latency.
