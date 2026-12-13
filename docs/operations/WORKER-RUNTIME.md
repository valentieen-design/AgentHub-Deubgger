# Diagnostic worker runtime

## Scope

The worker is a separate execution-plane process. It polls the PostgreSQL work queue, claims one job at a time with `FOR UPDATE SKIP LOCKED`, changes the run to `running`, emits durable lifecycle events, executes a registered deterministic adapter, stores a digest-backed evidence record, and completes the job only while its lease token remains valid.

The current experimental diagnostic set includes D1 repository-tree inventory, D2 TypeScript/JavaScript syntax parsing, D3 bounded in-memory TypeScript/JavaScript semantic type checks, D4 intra-file request-input-to-sensitive-sink taint heuristics, D6 static async-ordering and unobserved-promise heuristics, D7 same-file timer/listener/worker/socket/stream cleanup heuristics, D8 bounded ELF/PE/Mach-O/WebAssembly header metadata inspection, D10 static cryptographic API/algorithm patterns, D11 static clock/timezone patterns and D12 package, lockfile, secret, pipeline/container, selected infrastructure-as-code and runtime-security patterns. JSX accessibility is a separate cross-cutting heuristic, not D8 binary/ABI coverage. D5 and D9 remain unsupported. When the optional server-side model gateway is configured, the same durable diagnostic job invokes the supervisor to plan a bounded specialist task graph. Each selected specialist receives only the compact diagnostic evidence summary and dependency outputs, then returns evidence-grounded analysis. The worker persists the validated plan, model identity and specialist outputs as `agent_analysis` evidence and lifecycle events. If no model provider is configured, the deterministic diagnostic still completes and records supervision as skipped; provider failures are recorded separately and do not erase deterministic findings. This is model-backed evidence interpretation, not a code-execution agent or autonomous repair system. When a run is pinned to a GitHub connection, it retrieves the pinned commit and recursive Git tree, then downloads up to 100 supported TypeScript/JavaScript files root package/lockfiles, GitHub Actions workflows, Dockerfiles and selected Terraform, compose and Kubernetes/Helm files (512 KiB per file, 5 MiB total). It records source-file hashes, parser findings with file/line/column locations, cryptographic and temporal pattern findings, infrastructure/security findings, explicit coverage limits and SHA-256 evidence digests. It inventories package dependencies and flags declared install lifecycle scripts for review. It does **not** install dependencies, run package scripts, execute repository code, type-check the complete project, compile it, run tests, query vulnerability databases, validate licences, perform cryptographic known-answer testing, observe live clock drift, inspect real cloud policies or establish runtime correctness. Do not describe this as full source debugging.

## Database identity

Do not use `DATABASE_URL` or migration credentials for the worker. Provision a dedicated PostgreSQL login outside application migrations. The initial implementation uses a dedicated `BYPASSRLS` worker role because it must claim jobs across tenants. This is a privileged identity and must be isolated from API and user workloads.

Example DBA provisioning (replace database and role passwords through your secrets manager):

```sql
CREATE ROLE agenthub_worker LOGIN BYPASSRLS;
GRANT CONNECT ON DATABASE agenthub TO agenthub_worker;
GRANT USAGE ON SCHEMA public TO agenthub_worker;
GRANT SELECT, UPDATE ON work_items, diagnostic_runs TO agenthub_worker;
GRANT SELECT ON repository_connections TO agenthub_worker;
GRANT SELECT, INSERT ON diagnostic_run_events TO agenthub_worker;
GRANT INSERT ON evidence_objects TO agenthub_worker;
```

The worker role must receive no grants on users, memberships, projects, repository connections, audit events, or unrelated application tables. Restrict its network path to the database, rotate its credential, and monitor its activity. Revisit this model in favour of narrowly scoped `SECURITY DEFINER` queue functions before a production multi-tenant launch.

## Configuration

Set `WORKER_DATABASE_URL` to the dedicated worker connection string. Configure `GITHUB_APP_ID` and `GITHUB_APP_PRIVATE_KEY` in the worker's secret manager; never set these in the console or API. Configure GitHub App ID/private-key material through the worker's secret provider before enabling repository fetch; the worker exchanges its short-lived App JWT for a repository installation token and reads repository metadata, the pinned commit tree and bounded supported source/configuration blobs. Optional settings:

- `WORKER_ID`: stable worker identity; defaults to host, process and random suffix.
- `WORKER_POLL_INTERVAL_MS`: idle polling interval; defaults to 1000.
- `WORKER_LEASE_SECONDS`: lease duration, bounded to 30–900 seconds; defaults to 120. Active jobs renew their lease every third of the configured duration, with a five-second minimum heartbeat interval.
- `WORKER_DB_POOL_MAX`: database pool size; defaults to 2.\n- `AGENTHUB_MODEL_PROVIDER`: set to `openai-compatible` to enable model-backed supervisor and specialist analysis.\n- `AGENTHUB_MODEL_BASE_URL`, `AGENTHUB_MODEL_API_KEY`, `AGENTHUB_MODEL_NAME`: provider endpoint, server-side key and model identifier. Store the key only in the worker secret manager.\n- `AGENTHUB_MODEL_TIMEOUT_MS`: provider request timeout, 1000–120000 ms; defaults to 30000.

Apply migrations before starting the worker:

```sh
pnpm --filter @agenthub/api migrate
pnpm --filter @agenthub/worker dev
```

## Lifecycle and safety

- Claims are atomic and competing workers skip locked rows.
- Every claim receives a random lease token. Active execution renews the lease while the worker is running. Completion requires the same token and a live lease.
- Cancelled runs are not overwritten by a late worker.
- Infrastructure/handler errors are retried with bounded exponential delay and ultimately dead-lettered.
- SIGINT and SIGTERM stop polling and close the database pool.
- Lifecycle events are tenant-scoped in `diagnostic_run_events`; the API exposes them only after checking project/run membership.
- Small diagnostic and specialist-analysis evidence payloads are stored in PostgreSQL and are retrievable through tenant/project/run/evidence-scoped API reads. Large evidence requires an object-store adapter before production use.

## Approved repository patch proposals

The API exposes `POST /v1/projects/:projectId/runs/:runId/repository-patches` and `GET /v1/projects/:projectId/runs/:runId/repository-patches`. Creation requires an authenticated owner/admin/engineer, a successful diagnostic run pinned to a full commit SHA, a GitHub App repository connection, and an unexpired `repository_write` approval bound to the exact run, repository, base commit and canonical patch digest. The payload is restricted to bounded text-file replacements; path traversal, `.git`, environment/secret paths, dependencies, duplicate paths and oversized content are rejected.

The worker revalidates the immutable payload and repository/base binding, consumes the approval immediately before GitHub mutation, exchanges its App JWT for a short-lived installation token with `contents:write` scoped to that installation, and creates an `agenthub/<executionId>` proposal branch and commit through the GitHub Git API. Retries use the same execution UUID and patch digest; an existing branch is accepted only when its commit message carries the same execution/digest and its parent is the pinned base commit. The worker never merges, force-pushes, deploys, runs hooks or executes repository code. Resulting commit metadata is stored as tenant-scoped evidence and transition events. The patch execution ledger supports `prepared`, `applying`, `unknown`, `completed` and `failed` states. A lost response or exhausted lease after dispatch is preserved as `unknown`; a failure before any remote write is marked `failed`. An operator can inspect state and transition history through the tenant-scoped status endpoint.

## Approved remote sandbox execution

The API exposes `POST /projects/:projectId/runs/:runId/sandbox-execution`. It requires an authenticated owner/admin/engineer, a successful diagnostic run, and an unexpired approved `sandbox_execute` approval whose resource is exactly `run:<runId>:bundle:<sha256>:operation:<operation>`. It enqueues one `sandbox_execute` item per run. Migration 0009 extends the durable queue and constrains the required payload fields.

The worker re-reads the run's pinned source revision, validates the job payload, then calls `executeApprovedSandbox`. That function calculates a canonical execution digest, consumes the matching approval through the database function, and only then calls the configured HTTPS runner. The response must contain a constant-time-verified HMAC attestation bound to the approval, resource, tenant, execution UUID/digest, source revision/bundle digest, runtime image digest and operation. Isolation assertions, timestamps, exit code and output hashes are checked. The verified attestation and its signature are stored as tenant/run-scoped evidence and lifecycle events.

Migration 0010 permits idempotent replay only for the exact same consumed execution identity and digest. Migration 0011 adds a tenant-isolated immutable dispatch ledger and append-only transition history. The API commits the queue item and dispatch intent together; the worker records `dispatching`, `unknown`, `failed` and `completed` transitions. The status endpoint `GET /v1/projects/:projectId/runs/:runId/sandbox-execution` exposes tenant-scoped state and transition history. A verified attestation and evidence are persisted with the terminal completion transition in one transaction. The queue retries retain the same execution UUID; the remote runner must deduplicate by that UUID and reject a different request digest. This supports recovery after a lost response, but the runner must retain idempotency records across the worker retry window.

Required worker secrets/configuration:
- `AGENTHUB_SANDBOX_URL` — HTTPS runner base URL.
- `AGENTHUB_SANDBOX_TOKEN` — runner bearer token (minimum 16 characters).
- `AGENTHUB_SANDBOX_ATTESTATION_KEY` — shared HMAC key (minimum 32 bytes).
- `AGENTHUB_SANDBOX_IMAGE_DIGEST` — approved immutable OCI digest.
- `AGENTHUB_SANDBOX_ARTIFACT_HOSTS` — exact comma-separated HTTPS artifact host allowlist.
- Optional limits: `AGENTHUB_SANDBOX_CPU_MILLIS`, `AGENTHUB_SANDBOX_MEMORY_MIB`, `AGENTHUB_SANDBOX_PIDS`, `AGENTHUB_SANDBOX_TIMEOUT_SECONDS`, `AGENTHUB_SANDBOX_DISK_MIB`.

The repository now contains a Go runner daemon using gVisor runsc, private per-job tmpfs rootfs, sealed image paths, a guest-owned workspace, private namespaces, seccomp, no capabilities, no-new-privileges, bounded artifact retrieval, persistent idempotency state and HMAC attestations. This is implementation code, not proof of production security: the daemon has not yet been deployed to a dedicated host or tested against an installed runsc/kernel/rootfs. Keep execution disabled until that host is provisioned and adversarial isolation, egress, quota, cleanup, idempotency and cross-tenant tests pass. The worker does not run repository code locally and has no unsafe fallback.

## Current limits

This remains a single-process worker implementation. Model-backed analysis is sequential, bounded to six specialist tasks and 110 seconds per supervisor run; it has no tool invocation or mutation capability. The remote sandbox client and gVisor runner daemon implementation are present, but real execution is unavailable until a separately hosted runner is deployed, independently assessed and configured. The local transactional dispatch ledger is implemented, but the runner now exposes a tenant-scoped execution status endpoint and the worker queries it before same-ID redispatch; a scheduled background reconciler for `unknown` dispatches and external object storage remain outstanding, public-key attestation, signed event envelopes, database changefeed streaming, horizontal worker pool management, and live end-to-end/load/penetration/disaster-recovery acceptance. Do not run untrusted repository scripts in the worker process.
