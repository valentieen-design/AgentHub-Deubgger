# Diagnostic worker runtime

## Scope

The worker is a separate execution-plane process. It polls the PostgreSQL work queue, claims one job at a time with `FOR UPDATE SKIP LOCKED`, changes the run to `running`, emits durable lifecycle events, executes a registered deterministic adapter, stores a digest-backed evidence record, and completes the job only while its lease token remains valid.

The initial adapter supports D1 repository-tree inventory, D2 TypeScript/JavaScript syntax parsing and D3 root package-manifest inspection. When the optional server-side model gateway is configured, the same durable diagnostic job invokes the supervisor to plan a bounded specialist task graph. Each selected specialist receives only the compact diagnostic evidence summary and dependency outputs, then returns evidence-grounded analysis. The worker persists the validated plan, model identity and specialist outputs as `agent_analysis` evidence and lifecycle events. If no model provider is configured, the deterministic diagnostic still completes and records supervision as skipped; provider failures are recorded separately and do not erase deterministic findings. This is model-backed evidence interpretation, not a code-execution agent or autonomous repair system. When a run is pinned to a GitHub connection, it retrieves the pinned commit and recursive Git tree, then downloads up to 100 supported TypeScript/JavaScript files or root package manifests (512 KiB per file, 5 MiB total). It records source-file hashes, parser findings with file/line/column locations, explicit coverage limits and SHA-256 evidence digests. It reports dependency counts and flags declared install lifecycle scripts for review. It does **not** install dependencies, run package scripts, execute repository code, type-check the complete project, compile it, run tests, query vulnerability databases, validate licences or establish runtime correctness. Do not describe this as full source debugging.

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

Set `WORKER_DATABASE_URL` to the dedicated worker connection string. Configure `GITHUB_APP_ID` and `GITHUB_APP_PRIVATE_KEY` in the worker's secret manager; never set these in the console or API. Configure GitHub App ID/private-key material through the worker's secret provider before enabling repository fetch; the worker exchanges its short-lived App JWT for a repository installation token and reads repository metadata and the pinned commit tree. The current adapter does not download file blobs. Optional settings:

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

## Current limits

This is a single-process worker implementation. Model-backed analysis is sequential, bounded to six specialist tasks and 110 seconds per supervisor run; it has no tool invocation or mutation capability. It does not yet provide horizontal pool management, sandbox isolation, container attestation, CPU/memory/process limits, heartbeat renewal for long-running jobs, repository checkout, external object storage, signed event envelopes, or a streaming gateway. Do not run untrusted repository scripts in this worker.
