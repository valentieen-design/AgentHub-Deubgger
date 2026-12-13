# Diagnostic worker runtime

## Scope

The worker is a separate execution-plane process. It polls the PostgreSQL work queue, claims one job at a time with `FOR UPDATE SKIP LOCKED`, changes the run to `running`, emits durable lifecycle events, executes a registered deterministic adapter, stores a digest-backed evidence record, and completes the job only while its lease token remains valid.

The initial adapter is deliberately narrow: D1 source/revision metadata validation. The API can now register a GitHub repository against a project and pin a diagnostic run to that connection; repository fetching is the next adapter milestone. It checks reference syntax. It does **not** clone a repository, inspect source files, compile code, run tests, or establish that the referenced revision exists. The emitted evidence records these limitations. Do not describe this adapter as full source debugging.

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

Set `WORKER_DATABASE_URL` to the dedicated worker connection string. Configure GitHub App ID/private-key material through the worker's secret provider before enabling repository fetch; the current worker does not yet consume repository installation references. Optional settings:

- `WORKER_ID`: stable worker identity; defaults to host, process and random suffix.
- `WORKER_POLL_INTERVAL_MS`: idle polling interval; defaults to 1000.
- `WORKER_LEASE_SECONDS`: lease duration, bounded to 30–900 seconds; defaults to 120.
- `WORKER_DB_POOL_MAX`: database pool size; defaults to 2.

Apply migrations before starting the worker:

```sh
pnpm --filter @agenthub/api migrate
pnpm --filter @agenthub/worker dev
```

## Lifecycle and safety

- Claims are atomic and competing workers skip locked rows.
- Every claim receives a random lease token. Completion requires the same token and a live lease.
- Cancelled runs are not overwritten by a late worker.
- Infrastructure/handler errors are retried with bounded exponential delay and ultimately dead-lettered.
- SIGINT and SIGTERM stop polling and close the database pool.
- Lifecycle events are tenant-scoped in `diagnostic_run_events`; the API exposes them only after checking project/run membership.
- Small initial evidence payloads are stored in PostgreSQL. Large evidence requires an object-store adapter before production use.

## Current limits

This is a single-process worker implementation. It does not yet provide horizontal pool management, sandbox isolation, container attestation, CPU/memory/process limits, heartbeat renewal for long-running jobs, repository checkout, external object storage, signed event envelopes, or a streaming gateway. Do not run untrusted repository scripts in this worker.
