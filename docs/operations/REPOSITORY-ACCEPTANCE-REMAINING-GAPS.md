# Repository acceptance and remaining implementation gates

Status date: 2026-12-13
Target branch: `foundation/agenthub-platform-bootstrap`

This document supersedes older milestone wording where it conflicts with the current repository state. It is a repository acceptance register, not a production-readiness declaration.

## Verified repository baseline

The latest recorded validation for commit `5289c1aefee896a212bd98ad624d0edc5ef89b60` is GitHub Actions CI run [#564](https://github.com/valentieen-design/AgentHub-Deubgger/actions/runs/49133395523). The run completed successfully. Its job completed typecheck, unit tests, all PostgreSQL migrations against ephemeral PostgreSQL 16, approval/RLS integration checks, and production build.

The repository currently contains:
- Tenant-scoped API and console vertical slices for projects, repository connections, diagnostic runs, events, evidence metadata, governance approvals, operations and agent catalog.
- PostgreSQL-backed durable work queue, lease/heartbeat/retry/dead-letter handling, and a dedicated worker process.
- GitHub App source retrieval pinned to immutable commit revisions. Retrieved repository content is analysed as data; repository scripts are not run by the worker.
- D1–D8 diagnostic adapters. D9–D12 are registry/contract entries only until their authoritative definitions and implementations are added and tested.
- Evidence payload digest verification, authenticated polling-backed SSE, and bounded evidence-only model specialist analysis.
- Approval request/decision lifecycle and atomic approval consumption. Migration 0010 permits exact-intent replay only.
- An approved sandbox API/queue/worker dispatch path, HTTPS remote client, bounded response reader, HMAC attestation verifier and runner contract.

A green CI run proves only the paths exercised by CI. It does not prove a live identity provider, GitHub App, model provider, sandbox runner, external evidence store or production deployment.

## Remaining repository implementation

### 1. Remote sandbox service — blocked on a real isolation host

The worker client is present; the runner daemon is not. Do not add a local shell, Docker socket, shared-host process or privileged worker fallback.

The separate runner service must implement the contract in `workers/sandbox-runner/README.md` and must be independently security-tested. Minimum acceptance:
- Disposable Firecracker/KVM microVM or independently reviewed equivalent isolation boundary.
- Immutable digest-pinned image, read-only root, unprivileged identity, no-new-privileges, dropped capabilities, seccomp and mandatory access control.
- No host mounts, devices, credentials, host namespaces or runtime sockets.
- Network egress denied from the untrusted guest, including DNS. The trusted artifact fetcher must enforce exact host allowlists, resolve and reject private/link-local/metadata addresses, revalidate DNS on connection, reject redirects and defend against rebinding.
- Hard CPU, memory, PID, disk, file-size, output-size and wall-clock quotas.
- Process-tree termination and VM plus ephemeral-storage destruction on timeout, cancellation and worker/runner crash.
- Idempotency ledger keyed by execution UUID and bound to the canonical request digest. Same UUID plus changed digest must be rejected.
- Attestation keys separate from bearer credentials, versioned key rotation, exact request binding and replay protection.
- Adversarial tests for guest escape, egress, SSRF, DNS rebinding, resource exhaustion, cancellation, crash cleanup, duplicate delivery and cross-tenant isolation.

Do not configure runner credentials or enable execution until the independent runner acceptance suite passes. A worker-verified HMAC proves possession of the shared key, not that isolation assertions are truthful.

### 2. Dispatch reconciliation and outbox

**Repository implementation now present:** migration 0011 adds a tenant-isolated immutable sandbox dispatch ledger, append-only transition history, and a constrained SQL transition function. The API creates the dispatch intent and queue item in the same tenant transaction. The worker records dispatch attempts, preserves `unknown` after errors that occur after approval consumption, and records a terminal completion only in the same transaction as the attestation evidence. An authenticated tenant-scoped API read exposes current state and transition history. PostgreSQL CI tests exercise prepared → dispatching → unknown → dispatching → completed, reject duplicate terminal completion, reject immutable-intent mutation, and verify tenant isolation.

Retries retain the original execution UUID and request payload. The worker's approval-consumption function permits only exact-intent replay, and the runner contract requires the remote service to deduplicate that UUID and reject changed request digests. This is a local durable reconciliation ledger plus same-ID idempotent redispatch; it is **not** a live runner status-query implementation or proof of remote completion after an unavailable runner.

Remaining before production:
- Implement a runner status-query endpoint and reconciliation loop for `unknown` dispatches, using the same execution UUID and immutable request digest.
- Persist and verify a durable runner receipt before accepting completion. The current worker accepts the signed attestation returned by the execution POST.
- Reconcile stale `dispatching` and `unknown` records with bounded backoff, leases and operator-visible terminal states.
- Add crash-point integration tests against a real runner for failures before approval consumption, after consumption, before network dispatch, after runner acceptance, after runner completion and before local persistence.
- Prevent duplicate evidence and duplicate lifecycle events through unique execution/event keys.

The database-backed ledger does not replace the separate hardened microVM runner or its independent security acceptance.

Implement a dedicated execution-dispatch record/state machine before production use:
- Persist immutable execution UUID, tenant, approval, source bundle digest, image digest, operation, limits and canonical request digest before dispatch.
- Record transitions such as `prepared`, `approval_consumed`, `dispatching`, `accepted`, `completed`, `failed`, `unknown`, and `reconciled` with monotonic transition rules.
- Commit dispatch intent and queue work in one database transaction.
- On timeout or lost response, query the runner by the same execution UUID; never create a new UUID or consume a new approval merely to retry an uncertain dispatch.
- Persist the runner's durable receipt before accepting completion. Verify the returned attestation against the original immutable request.
- Reconcile stale `dispatching` and `unknown` records with bounded backoff, leases and operator-visible terminal states.
- Prevent duplicate evidence and duplicate lifecycle events through unique execution/event keys.
- Test crash points before approval consumption, after consumption, before network dispatch, after runner acceptance, after runner completion and before local persistence.

### 3. Approved repository mutation and patch execution

No repository-write or patch executor is considered implemented merely because governance approvals and policy contracts exist.

Before adding mutation:
- Define exact actions and resource identifiers, immutable base commit, patch digest and target repository/ref.
- Require a distinct authorized approver and consume the grant atomically immediately before mutation.
- Re-check tenant, repository installation, base revision, expiry and approval intent at execution time.
- Use GitHub App permissions scoped to the minimum repository and contents permission; never expose installation tokens to models or untrusted execution.
- Apply changes through GitHub APIs only, create a new branch/commit, and never force-push or write directly to a protected default branch.
- Make retries idempotent and reject changed patch digests.
- Require independent patch verification, tests, security checks and explicit acceptance before opening or updating a PR.
- Add integration tests for approval races, expiry, tenant mismatch, repository mismatch, stale base SHA, changed patch digest, API timeout and replay.

### 4. Capability completeness

D1–D8 have initial worker adapters. D9–D12 must not be invented from their names. Retrieve the authoritative capability definitions, document inputs/outputs/evidence and threat boundaries, then implement one adapter at a time with fixtures, bounded retrieval, deterministic tests and coverage limitations.

APEX modality runners remain unimplemented. MAML internals remain blocked on the authoritative MAML source specification. Do not claim either is integrated.

### 5. Evidence, eventing and operations

Still required before production:
- External object storage with tenant isolation, encryption, retention, deletion and signed download URLs for large evidence.
- Public-key worker/runner attestations and signed event envelopes if independent verification/non-repudiation is required; the current SHA-256 database digest and shared-key HMAC have narrower guarantees.
- Durable event delivery/changefeed rather than relying only on polling-backed SSE.
- Horizontal worker coordination, per-tenant concurrency and quota enforcement, backpressure and fairness.
- Operational runbooks for stuck leases, dead letters, key rotation, runner outage, database failover and evidence restoration.
- Load/soak, penetration, isolation, backup/restore and disaster-recovery acceptance.

## External prerequisites — deliberately deferred

- Render infrastructure remains unprovisioned. The prior Blueprint plan required payment details; no services or production database were created.
- MAML remains untouched pending the authoritative source specification.
- Live acceptance still requires owner-provided OIDC, GitHub App, model-provider and (only after runner security acceptance) sandbox credentials.
- Production database migrations, secrets, network policy, backup/restore and deployment acceptance have not been performed.

## Completion rule

Do not mark the platform production-operational until every applicable repository test passes and the external services above have passed live end-to-end and adversarial acceptance. Record each result with commit SHA, test/run link, environment, timestamp and evidence. No green CI badge substitutes for those checks.
