# Architecture closure and deployment gate

**Status:** Architecture baseline in progress. Render deployment is intentionally blocked until the closure criteria below are met.

## 1. Delivery rule

AgentHub is built as one coherent product, not as a collection of independently demoable services. Every capability must have an owner, contract, persistence model, authorization rule, operational surface, telemetry, failure behaviour and acceptance test.

The PDF baseline defines the starting intent. This repository is the implementation record. Where the baseline does not define a contract precisely, the gap must be recorded and resolved explicitly. Do not silently invent missing MAML internals or mark planned integrations as implemented.

## 2. Target system boundaries

### Experience plane
- Next.js operational console.
- Tenant and workspace switching.
- Agent directory and per-agent chat/workspace.
- Engineering Studio and workflow editor.
- Diagnostic run console: timeline, evidence, findings, patch review and verification.
- Approval inbox, policy visibility, audit explorer and administration.
- Accessible responsive interaction patterns and consistent design tokens.

### Control plane
- API gateway and versioned API contracts.
- Identity, session management, tenant membership and authorization.
- Project and repository connection management.
- Agent registry, model gateway, tool/capability registry and policy decision point.
- Durable workflow orchestration and approval state.
- Usage metering, quotas, billing hooks and feature entitlements.
- Audit and evidence indexing.

### Execution plane
- Ephemeral isolated workers for repository checkout, builds, tests and diagnostics.
- Explicit runtime profiles for containers, microVMs and WASM workloads.
- Network egress controls, resource quotas, secrets brokering and artifact boundaries.
- Language/toolchain-specific debugger adapters.
- APEX quality modality adapters, each independently versioned and conformance-tested.
- Worker lifecycle, cancellation, timeout, cleanup and quarantine controls.

### Data and event plane
- PostgreSQL as the transactional system of record.
- Object storage for immutable diagnostic evidence, artifacts and reports.
- Durable workflow/event infrastructure for long-running jobs.
- Redis only for cache, ephemeral coordination or rate limiting where justified; never as the sole record of a workflow.
- Search/indexing layer for code, evidence and knowledge retrieval.
- Versioned event envelopes, idempotency keys, outbox/inbox handling and replay-safe consumers.

### Trust and governance plane
- Tenant isolation enforced in application and database layers.
- OIDC-compatible identity and short-lived sessions/tokens.
- Least-privilege service identities and scoped tool grants.
- Policy-as-code for autonomy levels, approval requirements and environment boundaries.
- Secret redaction, encryption in transit/at rest, signed build artifacts, SBOM and provenance.
- Append-only audit records and traceable evidence lineage.
- Human approval for sensitive repository writes, deployments and production actions.
- Emergency stop, revocation, worker termination and rollback procedures.

## 3. Core end-to-end workflow

1. User authenticates and selects a tenant/workspace.
2. User creates or selects a project and connects a repository through an authorized SCM integration.
3. A diagnostic request is validated against tenant, role, quota, autonomy level and project policy.
4. The orchestrator creates a durable run and emits a correlated run identifier.
5. A planner decomposes the request into bounded tasks and assigns registered specialist agents.
6. Agents receive only scoped context and capabilities; tool calls are policy-checked before execution.
7. Execution workers provision an isolated, ephemeral workspace pinned to a repository revision and toolchain image.
8. Diagnostics reproduce the issue and collect structured findings, logs, traces and artifacts.
9. A proposed patch is created in an isolated branch/worktree. No production mutation occurs at this stage.
10. Verification runs unit, integration, regression, security, quality and policy checks appropriate to the change.
11. An independent verifier evaluates the evidence and patch against the acceptance contract.
12. A human approval is requested when policy requires it.
13. The approved change is delivered through the SCM integration. Deployment is a separate, separately authorized workflow.
14. Evidence, decisions, artifacts, timings, costs and audit events are retained under tenant scope.
15. The UI presents the complete run timeline and final outcome. Failed or cancelled runs expose actionable failure state and cleanup evidence.

Every transition must be idempotent or guarded against duplicate execution. Long-running tasks must survive API restarts. Cancellation must propagate to child tasks and workers.

## 4. Required service contracts

Each service must publish:
- Versioned request/response schemas and event schemas.
- Authentication and authorization requirements.
- Tenant context propagation rules.
- Timeout, retry, idempotency and rate-limit behaviour.
- Error taxonomy and machine-readable error codes.
- Health, readiness and dependency health semantics.
- Metrics, traces and structured logs with correlation IDs.
- Data ownership and retention rules.
- Compatibility and migration policy.

No service may read another service's private database tables as an integration shortcut. Use its API or an explicitly versioned event contract.

## 5. Architecture closure checklist

Render deployment remains blocked until all applicable items are evidenced.

### Product and UX
- [ ] Complete navigation and role-aware operational UI mapped to every user workflow.
- [ ] Working screens for projects, repositories, agents, chat, workflow studio, diagnostics, evidence, approvals, settings and audit.
- [ ] Loading, empty, error, permission-denied, offline and long-running states.
- [ ] Accessibility checks and responsive layouts.
- [ ] UI actions call real APIs; no decorative controls presented as working features.

### Identity and tenancy
- [ ] OIDC login, session lifecycle, logout and account recovery path.
- [ ] Tenant membership and role model with server-side authorization.
- [ ] Tenant isolation tests for every tenant-owned resource.
- [ ] Cross-tenant negative tests at API and database levels.
- [ ] Secure secret storage and rotation.

### Core product flow
- [ ] Project and SCM connection lifecycle.
- [ ] Verified webhook signatures and replay protection.
- [ ] Durable diagnostic run creation, execution, cancellation and recovery.
- [ ] Model gateway with provider abstraction, budgets, timeouts and redaction.
- [ ] Real agent execution with scoped tools and auditable tool calls.
- [ ] At least one complete supported diagnostic adapter and one complete APEX modality adapter.
- [ ] Evidence storage, retrieval, integrity hashes and retention.
- [ ] Patch review and approval workflow.

### Execution safety
- [ ] Isolated worker provisioning and destruction tested.
- [ ] Network egress policy and resource limits enforced.
- [ ] No host credentials or unrestricted host mounts exposed to workloads.
- [ ] Worker timeout, cancellation, crash recovery and cleanup tests.
- [ ] Untrusted repository content treated as data, never as trusted instructions.
- [ ] Repair gate blocks missing reproduction, failed checks, missing independent verification or stale source revisions.

### Operations and resilience
- [ ] OpenTelemetry traces, metrics and structured logs across UI, API, orchestration and workers.
- [ ] SLOs defined for API availability, run completion, queue delay and event delivery.
- [ ] Backups, restore drills, migration rollback and disaster recovery documented and tested.
- [ ] Rate limits, quotas, abuse controls and cost ceilings.
- [ ] Security threat model, dependency scanning, secret scanning, SBOM and artifact provenance.
- [ ] Load, soak, burst, concurrency and failure-injection test plans with measured baselines.
- [ ] Runbooks, on-call ownership and incident procedures.

### MAML and baseline reconciliation
- [ ] Exact MAML specification and source material located.
- [ ] MAML components mapped to repository modules and contracts.
- [ ] Conflicts, omissions and superseded elements recorded in an architecture decision log.
- [ ] Integration tests demonstrate that required MAML behaviour is preserved.

## 6. Render deployment and real-time validation plan

Render is the first hosting target for a controlled test environment, not a substitute for architecture. Hosting topology will be selected only after service boundaries and dependencies are stable.

Expected deployment units, subject to implementation:
- Web console service.
- API service.
- Worker service(s), separated by trust and resource profile.
- PostgreSQL managed database.
- Redis or durable queue only where the selected orchestration design requires it.
- Object storage compatible with the evidence/artifact interface.
- Background scheduler/orchestrator where not embedded in a separately managed durable workflow service.

Before deployment:
1. Provide environment-specific configuration and schema validation.
2. Provision secrets through the hosting platform's secret mechanism.
3. Run migrations as a controlled release step, never as an uncontrolled per-instance startup side effect.
4. Configure health/readiness probes and graceful shutdown.
5. Set worker concurrency, memory, CPU, timeout and queue limits.
6. Configure private service networking and outbound allowlists.
7. Enable logs, metrics, traces and alert thresholds.
8. Deploy to a non-production environment with synthetic tenants and non-sensitive repositories.

Validation sequence:
- Smoke tests after each deployment.
- API and UI functional tests against the hosted environment.
- Concurrent diagnostic-run tests.
- Queue saturation and back-pressure tests.
- Long-duration soak tests.
- Worker crash, API restart, database failover and queue interruption tests.
- Tenant-isolation and authorization penetration tests.
- Cost-per-run and resource-consumption measurements.
- Rollback and restore rehearsal.

No production customer data or unrestricted repository credentials are to be used in initial stress tests.

## 7. Performance and reliability acceptance

Targets must be agreed and measured against a stated workload. Do not publish performance claims without a reproducible test report.

Record at minimum:
- Concurrent users and concurrent runs.
- Request rate and payload sizes.
- Queue wait and end-to-end run duration (p50/p95/p99).
- API latency and error rate (p50/p95/p99).
- Worker startup time, CPU, memory and disk usage.
- Event delivery lag and duplicate handling.
- Database connection use, query latency and lock contention.
- Recovery time after injected failures.
- Cost per completed diagnostic run.

## 8. Release gates

- **Gate A — Architecture:** service map, data ownership, trust boundaries, event/API contracts and decisions reviewed.
- **Gate B — Product closure:** every critical workflow has a real operational UI and API path.
- **Gate C — Safety closure:** tenant isolation, authorization, worker isolation, repair controls and audit evidence pass.
- **Gate D — Operational closure:** observability, backups, runbooks, recovery and release automation pass.
- **Gate E — Hosted validation:** Render test deployment passes smoke, load, soak and failure-injection suites.
- **Gate F — Production readiness:** security review, SLO evidence, cost limits, incident ownership and rollback approval.

A gate is complete only when its evidence is linked from the repository. A checklist tick without test output, review record or artifact is not evidence.

## 9. Technology selection discipline

Use advanced technology where it solves a demonstrated requirement. Candidate capabilities include MCP and A2A interoperability, WASI/WASM components, microVM isolation, eBPF observability, policy-as-code, fuzzing/property-based testing, deterministic replay, hybrid retrieval and cryptographic agility. Each adoption requires a threat/benefit assessment, operational owner, compatibility test and measurable reason. Technology novelty alone is not an acceptance criterion.

## 10. Current truth

The current foundation branch is not architecture-complete and is not ready for Render deployment. It contains starter UI/API scaffolding, contracts, governance primitives, a run state machine, initial tenant-aware schema and tests. Actual identity, persistence integration, model/agent execution, durable orchestration, execution isolation, modality adapters, operational UI workflows and production operations remain implementation work. The architecture closure checklist is intended to prevent those gaps from being mistaken for finished capabilities.
