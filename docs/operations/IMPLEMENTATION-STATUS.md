# Implementation status

## Implemented in the foundation branch
- Next.js/React console with responsive control-plane navigation, immersive overview, animated system motif, keyboard command palette (⌘/Ctrl+K), module navigation, onboarding dialog and explicit local-preview/readiness states. The Projects module now uses OIDC access tokens to list/create tenant projects, connect GitHub repositories, queue diagnostics against a full pinned commit SHA, cancel eligible runs, and inspect run lifecycle events and evidence metadata. Sign-in/sign-out actions are exposed when OIDC is configured. Other module screens remain preview shells.
- NestJS API bootstrap with liveness and dependency readiness endpoints.
- PostgreSQL connection pool, health check and transaction-safe tenant context helper.
- Migration runner with advisory locking, checksums and transactional migration execution. Migrations have not yet been run against a provisioned database.
- OIDC JWT verification using remote JWKS, issuer/audience/expiry checks and fail-closed configuration.
- Tenant-scoped project list/create endpoints with membership and role checks, audit events and automated controller tests. Versioned API routes use the single global `/v1` prefix.
- Tenant-scoped GitHub repository connection list/create endpoints and Projects UI forms. The API stores a GitHub App installation reference, never an installation token or private key.
- Diagnostic-run create/list/detail/cancel API, tenant-checked lifecycle event retrieval and tenant-checked evidence metadata retrieval. Projects UI can queue a run against a connected repository and full 40-character commit SHA, then inspect recorded lifecycle events and evidence metadata. Runs may be pinned to a project repository connection; the connection ID is included in the durable job payload. Run creation and durable queue insertion share one database transaction; cancellation updates the run, cancels queued/leased work and records an audit event.
- PostgreSQL row-level security policies for tenant-owned records.
- Typed run-event and diagnostic contracts.
- Sixteen specialist role definitions exposed through an authenticated tenant agent-catalog API and a responsive console directory. The UI explicitly marks each role as defined/not connected; these are not executing agents.
- Bounded supervisor runtime integrated into the durable diagnostic worker when a server-side model provider is configured. It generates a versioned specialist task DAG, validates allowlisted agent IDs, task/output budgets, dependency integrity and cycles, then invokes explicitly registered specialist handlers in dependency order. Specialist calls analyse bounded diagnostic summaries only; no tools, shell, network, repository writes, deployments or secrets are exposed. The model plan and specialist outputs are persisted as tenant-scoped `agent_analysis` evidence and run events. Without provider configuration, the diagnostic worker continues deterministic checks and records supervision as skipped. This is bounded evidence analysis, not autonomous code execution or repair.
- Provider-neutral model gateway integrated into worker-side supervisor and specialist analysis, with bounded message/context/token validation and an OpenAI-compatible chat-completions adapter. Provider URLs require HTTPS except loopback development, API keys remain server-side, provider error bodies are suppressed, requests have timeouts and redirects are rejected. Live provider calls require `AGENTHUB_MODEL_PROVIDER`, `AGENTHUB_MODEL_BASE_URL`, `AGENTHUB_MODEL_API_KEY` and `AGENTHUB_MODEL_NAME` in the worker environment.
- Canonical 12D registry aligned to the original AgentHub blueprint. D1 repository inventory and D2 TypeScript/JavaScript syntax are experimental; D10 cryptographic API misuse patterns, D11 wall-clock/timezone patterns and D12 package/secret/pipeline/container/IaC/runtime-security patterns are experimental. D3–D9 remain unsupported. JSX accessibility is a separate cross-cutting heuristic, not D8 binary/ABI coverage.
- Workflow run state machine.
- PostgreSQL-backed durable work queue with tenant-scoped jobs, atomic `FOR UPDATE SKIP LOCKED` claims, bounded leases, lease renewal, lease-token completion, retry scheduling, cancellation and dead-letter handling. Diagnostic run creation enqueues its work item in the same database transaction.
- Dedicated worker process with a separate database principal, atomic job claims, lease-token guarded completion, retry/dead-letter handling, graceful shutdown and durable diagnostic run events.
- Non-repository fallback D1 adapter validates source-revision reference syntax and records a SHA-256 evidence digest.
- GitHub App execution-plane integration: worker signs short-lived App JWTs, exchanges them for installation access tokens, retrieves the connected repository and pinned commit, and inventories the recursive Git tree.
- Bounded TypeScript/JavaScript and root package.json retrieval (up to 100 files, 512 KiB per file, 5 MiB total); no repository code or package scripts are executed.
- D1 repository inventory, D2 parser findings and D12 package-manifest, lockfile, secret-pattern, pipeline/container, selected IaC and runtime-security evidence; D10 static cryptographic patterns; D11 static temporal patterns; plus separate JSX accessibility heuristics. These are bounded static checks with explicit limitations and SHA-256 evidence digests. Evidence payloads are persisted in PostgreSQL and retrieved through tenant/project/run/evidence-scoped APIs. No dependency installation, runtime execution, hardware debugging, binary disassembly, cryptographic certification or live infrastructure inspection is implied. GitHub credentials remain worker-only.
- Tenant-scoped diagnostic run event timeline API: `GET /v1/projects/:projectId/runs/:runId/events`.
- Tenant-scoped operations APIs for project/run/queue aggregates and recent run feed; bounded result sizes and tenant predicates are enforced.
- Tenant-scoped governance audit read API with role gating (`owner`, `admin`, `auditor`) and bounded result sizes.
- Persisted tenant-scoped approval requests with a 24-hour expiry, constrained action/resource/reason fields, owner/admin decision rights, self-approval prevention, single-transition semantics and audit events. The console Governance panel can create, approve and reject requests.
- Console Operations panel for live tenant metrics, recent diagnostic runs and durable queue counts.
- Console Governance panel for approval requests/decisions and tenant audit event review. Audit retention and immutability still depend on database and storage operations.
- Repair acceptance gate requiring reproduction, tests, security checks, independent verifier, patch hash and pinned source revision.
- Tenant/autonomy policy evaluator with deny-by-default boundaries. The evaluator now applies explicit A0–A4 action ceilings and validates repository-write approval grants against tenant, distinct approver, action, resource and expiry. The approval lifecycle is persisted and exposed in the API/console. Worker-side grant consumption is implemented for sandbox execution and GitHub patch proposal creation; other mutation paths remain disabled.
- Approval-gated GitHub patch proposal executor: tenant-scoped enqueue/status APIs, immutable patch ledger, bounded text-file/path policy, exact patch digest, execution-time `repository_write` grant consumption, GitHub App installation-scoped contents-write token, pinned-base proposal branch/commit, idempotent retry validation and tenant-scoped evidence. It never merges, force-pushes, deploys or executes repository code.
- APEX modality registry and test-definition contracts; modality runners are not implemented.
- Enterprise target topology documented as 15 independently deployable machine services, with 15 candidate technology additions and explicit trust boundaries, contracts, data ownership and release gates. These are target architecture decisions, not deployed services.
- CI workflow for typecheck, tests and build.

## Not implemented / not production-ready
- User, tenant and membership provisioning lifecycle; invitation and role administration.
- Live console authentication against a configured OIDC provider and API-backed project, repository and diagnostic workflow are implemented as a first vertical slice; actual IdP configuration, tenant/user provisioning, GitHub App setup and end-to-end sign-in/worker tests remain outstanding. Global run queue, evidence vault, agent/workflow screens are not yet API-connected.
- GitHub/GitLab OAuth, repository installation, webhook signature verification and repository sync.
- Horizontal worker pool orchestration, the separately hosted hardened microVM sandbox daemon, live runner status reconciliation and independent process/VM isolation acceptance. The worker has an approved remote dispatch client and durable dispatch ledger, but does not execute untrusted code locally.
- Production model-provider credentials, quota/cost controls, provider failover, model evaluation and live acceptance testing. The worker integration is optional and disabled until provider environment variables are configured. It performs evidence-only specialist analysis; tool mediation, sandboxed code execution, autonomous repair and mutation approval consumption are not implemented.
- Real language/runtime debugger adapters and sandbox provisioning.
- APEX modality execution engines and MAML integration. The exact MAML source specification is still required before its internals can be implemented accurately.
- External object storage for large evidence, cryptographically signed worker events and streaming/event transport. Current bounded diagnostic and model-analysis evidence payloads are stored in PostgreSQL with SHA-256 digests. Approval records are not yet consumed by worker mutation paths.
- Complete operational console, settings, organization management, model-backed agent execution and agent-specific chat experiences. The Operations and Governance read views are now API-backed; policy administration, global evidence payload vault and tenant settings remain outstanding.
- Production infrastructure, deployment, secrets integration, load/soak testing, disaster recovery and security review.

Do not expose planned capabilities as available product features until implementation and acceptance tests pass. A green CI run validates only the code paths covered by the current workflow; it does not establish production readiness.


## Deployment milestone (2026-12-13)
- Added a Render Blueprint at the repository root for the console, API, dedicated worker and PostgreSQL in Frankfurt. Blueprint auto-sync is disabled pending an explicit review of the first infrastructure plan.
- Added a one-time worker-role bootstrap script. It creates a dedicated BYPASSRLS login and grants only the worker's documented queue, run, repository-linkage, event and evidence operations. The password is entered interactively in psql and is not stored in source control. This role still requires live provisioning and validation against Render Postgres.
- Added a production deployment runbook with identity, secrets, migration, tenant-isolation, lifecycle, reliability, security and observability acceptance gates.
- Connected Render workspace discovery confirmed the target workspace currently has no services, databases or approved Blueprints.
- Initial Blueprint planning returned `need_payment_info` for the three compute services and PostgreSQL. No infrastructure resources were created and no deploy was triggered.
- The earlier deployment milestone commit `88c1591b9760ff94f4f09e24ff7263abcf93e8da` is superseded by the current implementation branch; see the verified diagnostic milestone below.
- Production remains blocked on Render billing, owner-configured OIDC/GitHub/model credentials, worker-role provisioning, live acceptance tests and the outstanding sandbox, approval-consumption, D4–D12, APEX, MAML, evidence-signing/storage, load/security and DR work.


## Repository implementation milestone (2026-12-13)
- D4 static secret-pattern diagnostics are integrated into the GitHub worker. Findings record path, line, rule and a short SHA-256 fingerprint; raw matched values are not persisted. CI run #377 passed on commit `b8b7fd88467a1b59e5966be69be1d7a4449e25e2`.
- D5 dependency reproducibility checks inspect bounded package manifests and npm/pnpm/yarn lockfile formats, manager pins, missing/multiple lockfiles and malformed lockfile headers.
- D6 pipeline/container checks inspect GitHub Actions permissions, pull_request_target use, action SHA pinning, checkout credential persistence, Dockerfile runtime user and unsafe build patterns.
- D7 runtime source checks inspect dangerous dynamic execution, TLS verification disablement, wildcard CORS and unsafe HTML sinks.
- D8 TSX/JSX AST checks inspect image alt attributes, form-control accessible names, empty interactive elements and non-native click targets.
- The GitHub adapter now retrieves bounded package lockfiles, workflow YAML and Dockerfiles from the pinned commit for these checks. It still does not execute repository code.
- D5–D8 worker integrations and tests passed CI run #421 on commit `d8ebf256ba0059f4464ee1383874d02033741eb1`: typecheck, unit tests and production build all succeeded. See [CI run](https://github.com/valentieen-design/AgentHub-Deubgger/actions/runs/49062270102).
- Added migration `0007_evidence_integrity.sql` and worker/API support for retaining the exact serialized evidence payload plus a SHA-256 digest. The evidence detail endpoint recalculates the digest and reports whether it matches. This detects payload corruption relative to the stored digest; it is not a digital signature or protection against a privileged database attacker.
- D9–D12, sandbox execution, approval-grant consumption, APEX modality runners, MAML, external object storage, cryptographic signing, streaming, live infrastructure and full end-to-end/security/load/DR acceptance remain outstanding.


## Streaming milestone (2026-12-13)
- Added an authenticated server-sent events endpoint for diagnostic run timelines at `GET /projects/:projectId/runs/:runId/stream`.
- Streams are tenant/project/run scoped, use the `Last-Event-ID` header for resume, order events by occurrence timestamp and UUID, and poll with bounded intervals and batches.
- Transient polling errors are retried on the next interval. Stream subscriptions stop polling when the client disconnects.
- Added unit tests for ordered delivery, cursor advancement and transient database errors.
- CI run #434 passed at commit `e2953a14a6e6b5e45a7bf104ed89591e802eb911`: typecheck, unit tests and production build succeeded.
- This is polling-backed SSE, not database push/CDC. Production proxy timeout, reconnect, concurrency and load behavior still require live acceptance testing.


## Approval execution-boundary milestone (2026-12-13)
- Added migration `0008_approval_grant_consumption.sql` with a narrowly scoped SECURITY DEFINER function that atomically consumes an approved governance record once, bound to tenant, action, resource, execution ID and execution digest. It rejects expired, unapproved, mismatched and previously consumed requests, and records consumption in the audit log.
- The worker database role receives EXECUTE on that function only; it does not receive direct SELECT/UPDATE access to `governance_approvals`.
- Added a typed worker client and unit tests for grant-consumption outcomes. The primitive is not yet connected to a repository-write, patch or sandbox execution path because those mutation executors do not exist. No approved record should be treated as an executable capability until that path is wired and integration-tested.
- CI run #448 passed at commit `70205f32a8dff305a6406c3e819f948ba7a26a71`, including typecheck, tests and production build.


## Final approval migration verification (2026-12-13)
- Rebuilt and re-read migration 0008 after checking the complete SQL file. It now includes the all-or-none consumption constraint, explicit non-null digest validation, strict action/resource/worker input checks, atomic conditional update, one-time consumption and an audit event.
- The database migration itself has not been applied to a live database. CI does not execute PostgreSQL migrations; this still requires a disposable/live PostgreSQL migration test before production.
- CI run #465 passed on commit `bd5f38b1a7b14f4d9aa9be9a727c505ff27c46d4`: typecheck, unit tests and production build succeeded.


## PostgreSQL migration and approval integration stage (2026-12-13)
- CI now provisions an ephemeral PostgreSQL 16 service for every validation run, applies the complete ordered migration set through the repository migration runner, and executes a real database integration suite for approval consumption.
- The integration suite checks concurrent consumers (exactly one succeeds), replay denial, expiry, pending-state denial, action/resource binding, malformed execution digests, one audit record per successful consumption, and the worker's function-only approval permissions.
- This validates the database function and role boundary in CI. It does not provision or migrate the production database, nor does it connect approval consumption to an execution adapter.
- Verified by GitHub Actions run #481 on commit `1d73e5bc02f2ef691aa9039c30453d478afcfd7c`: typecheck, 90 unit tests, all eight PostgreSQL migrations, approval integration checks and production build passed. See [CI run](https://github.com/valentieen-design/AgentHub-Deubgger/actions/runs/49063968591).

## Approved sandbox execution repository stage (2026-12-13)
- Added migration 0009_sandbox_execution_queue.sql, extending the durable queue with a constrained sandbox_execute work-item type and required immutable execution payload fields.
- Added authenticated API route POST /v1/projects/:projectId/runs/:runId/sandbox-execution. It requires owner/admin/engineer membership, a successful diagnostic run, and an unexpired approved sandbox_execute grant. The grant resource is bound to the exact run, source bundle SHA-256 and operation. Duplicate sandbox queue items for a run are rejected.
- Integrated sandbox queue processing into the worker. The worker rechecks the run's pinned revision, loads runner configuration only from its environment, consumes the grant immediately before dispatch, and persists the verified signed attestation as tenant/run-scoped evidence and lifecycle events.
- Added services/worker/src/sandbox-executor.ts: HTTPS-only remote dispatch, exact artifact-host allowlist, pinned source revision and OCI image digest, allowlisted operations (test, build, lint), bounded CPU/memory/PID/disk/time limits, canonical execution digest, bounded response streaming, HMAC-SHA256 verification in constant time, strict attestation binding and isolation assertions. There is no local shell/container fallback.
- Added migration 0010_approval_execution_idempotency.sql. A consumed approval can be replayed only for the exact same tenant, approval, action, resource, execution UUID and digest. This allows queue recovery using the same idempotency key; the runner must deduplicate that key and reject digest changes.
- Added tests for API authorization and queue creation, approval-before-dispatch, immutable request digest, HTTPS/image/source pinning, artifact allowlisting, missing approvals, HMAC tampering, weak isolation claims, response size limits and retry behavior.
- Expanded PostgreSQL CI integration coverage to verify tenant RLS isolation, fail-closed missing tenant context, approval concurrency, exact-intent replay, digest mismatch rejection, audit uniqueness and restricted worker grants.
- Verified on commit 1c28eb8bf4031d5c20532cff66a5f6aa6e8b9cca, GitHub Actions run #561: TypeScript typecheck, 105 unit tests, migrations 0001–0010 against ephemeral PostgreSQL 16, PostgreSQL approval/RLS integration tests and production build all passed. https://github.com/valentieen-design/AgentHub-Deubgger/actions/runs/49133209034
- Important boundary: the API/queue/worker client and attestation verifier are implemented, but the independently hosted sandbox daemon is not in this repository and no runner endpoint is configured. No untrusted code has been executed. The runner contract in workers/sandbox-runner/README.md is mandatory; production execution remains disabled until a hardened microVM/equivalent runner is deployed, independently assessed and passes adversarial isolation, egress, quota, cleanup, idempotency and cross-tenant tests.
- The current API/worker flow has no durable transactional outbox beyond the existing PostgreSQL work queue, and no live runner reconciliation acceptance. Render and MAML remain reserved for the final stage.
