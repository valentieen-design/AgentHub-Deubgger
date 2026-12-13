# AgentHub enterprise service topology

## Status and decision rule

This is the target service architecture for the platform. A service is considered implemented only when its deployable artifact, API/event contracts, identity model, persistence ownership, health checks, tests, telemetry and deployment definition exist. A directory, role definition or diagram is not evidence of a running service.

The current repository implements only part of the control plane, PostgreSQL-backed queue, diagnostic worker, D1–D3 initial adapters and a console shell. The services below are the complete target topology, not a claim that all 15 are deployed.

## 15 independently deployable machine services

| # | Service | Responsibility | Primary interfaces | Data ownership | Isolation / failure boundary |
|---|---|---|---|---|---|
| 01 | Identity & Tenant Authority | OIDC federation, tenant membership, service identity, SCIM lifecycle and session policy | OIDC, SCIM, signed JWT, SPIFFE identity | Tenants, principals, memberships, sessions | Tenant-scoped transactions; short-lived identities |
| 02 | API Edge & Experience Gateway | Console BFF, API routing, quotas, request validation and websocket/SSE fan-out | HTTPS, REST, SSE, WebSocket | Rate-limit and request metadata only | Stateless replicas; per-tenant quotas |
| 03 | Agent Orchestrator | Durable multi-agent task graph, delegation, retries, approvals and compensation | Workflow API, event contracts | Workflow state and task history | Durable workflow replay; bounded concurrency |
| 04 | Agent Runtime Fabric | Isolated specialist agent processes, tool adapters and per-agent chat sessions | A2A, MCP, internal RPC | Agent session state and tool grants | Per-run sandbox; no ambient credentials |
| 05 | Model Gateway | Provider routing, model policy, token budgets, evaluation, failover and redaction | OpenAI-compatible API, provider SDKs | Model routing policy and usage ledger | Provider circuit breakers; tenant budgets |
| 06 | Context & Knowledge Fabric | Hybrid retrieval, project graph, indexed docs/code and provenance-aware context | Search API, vector/graph query | Tenant-partitioned index and graph | Tenant-keyed encryption and retrieval filters |
| 07 | Event Backbone | Durable event delivery, ordering, replay and service decoupling | NATS subjects, schema-versioned events | Stream metadata and offsets | Replicated streams; dead-letter subjects |
| 08 | Workflow & Automation Engine | Scheduled and event-driven workflows, human gates and external automation | Temporal workflows, webhooks | Workflow definitions and schedules | Deterministic replay; activity timeouts |
| 09 | Secure Execution & Sandbox | Untrusted build/test/debug execution with snapshots and resource limits | Sandbox job API, OCI/WASM artifacts | Ephemeral workspace metadata | Firecracker/Kata microVM; network egress policy |
| 10 | TITAN Diagnostic & Repair | D1–D12 adapters, reproduction, diagnosis, root cause, patch proposal and independent verification | Diagnostic contracts, LSP/compiler adapters | Findings, patch candidates and verification results | Read-only by default; patch writes require approval |
| 11 | APEX Quality Fabric | Browser, API, mobile, accessibility, visual, performance, AI-evaluation and document test runners | Test-plan API, runner events | Test definitions, runs and results | Runner pool isolation; deterministic fixtures |
| 12 | SCM & Artifact Supply Chain | GitHub/GitLab installation, pinned revisions, source snapshots, artifact registry and webhook intake | SCM APIs, OCI registry, signed webhooks | Repository links, artifact metadata | Installation-scoped credentials; immutable revisions |
| 13 | Policy, Approval & Autonomy Authority | Policy evaluation, approval workflows, scoped grants, revocation and kill switch | OPA/Cedar policy API, approval events | Policies, decisions, grants and approvals | Deny by default; signed decision records |
| 14 | Evidence, Audit & Provenance Vault | Immutable audit records, evidence indexing, artifact attestations and retention | Evidence API, in-toto attestations | Evidence metadata, hashes, audit records | Append-only storage, retention locks, tenant keys |
| 15 | Observability, SRE & FinOps | Metrics, traces, logs, SLOs, alerting, cost attribution and capacity control | OpenTelemetry, Prometheus, alert webhooks | Telemetry, SLO and cost aggregates | Redaction, bounded cardinality, isolated tenant views |

## Fifteen technology additions

These are selected as architecture candidates. They must be adopted behind adapter interfaces and evaluated with security, licensing, operational maturity and load tests before production selection.

1. **SPIFFE / SPIRE** — workload identity and short-lived service credentials.
2. **Envoy Gateway** — API edge, routing, rate limits and service traffic policy.
3. **Temporal** — durable orchestration, retries, timers and workflow replay.
4. **A2A protocol** — explicit agent-to-agent task and capability exchange.
5. **Model Context Protocol (MCP)** — governed tool and context integration.
6. **NATS JetStream** — durable event streams, replay and work distribution.
7. **Firecracker microVMs** — strong per-job isolation for untrusted workloads.
8. **WASI Component Model** — portable capability-scoped execution modules.
9. **Open Policy Agent (OPA)** — versioned policy-as-code evaluation.
10. **Cedar** — typed authorization policies and explainable decisions.
11. **OpenTelemetry** — vendor-neutral traces, metrics and logs.
12. **Sigstore / Cosign** — signing and verification for container and build artifacts.
13. **SLSA + in-toto** — build provenance and verifiable supply-chain attestations.
14. **eBPF** — kernel-level runtime visibility and network/process observability, subject to host compatibility.
15. **Hybrid graph + vector retrieval** — relationship-aware code/document context with tenant-scoped retrieval.

## Cross-service invariants

- Every user request and machine task carries a verified tenant and principal identity. Tenant identifiers from arbitrary headers are never trusted.
- Service-to-service access uses workload identity, short-lived credentials and explicit audience/scope grants.
- Events are schema-versioned, idempotent and include correlation, causation and tenant metadata. Secrets and raw personal data are excluded.
- Each service owns its writes. Cross-service state changes use APIs/events, not shared-table mutation.
- All external side effects have idempotency keys, timeouts, retry budgets and compensating actions.
- Untrusted source code and build tools never run in the API process or on the worker host. They run only in a separately isolated execution plane.
- Model outputs are untrusted proposals. Policy and deterministic verification gates decide whether actions may proceed.
- Production changes require explicit approval, independent verification, staged rollout and tested rollback.
- Evidence is hash-addressed, source-revision pinned and traceable to the actor, policy version, tool version and execution environment.
- All service contracts have version compatibility tests and failure-mode tests.

## Deployment topology

- **Control plane:** API edge, identity authority, orchestration, model gateway, policy authority, workflow engine, console and audit/evidence APIs.
- **Data plane:** PostgreSQL, event backbone, object storage, search/graph indexes, telemetry backend and artifact registry.
- **Execution plane:** disposable microVM workers, WASI modules, browser/API/mobile test runners and TITAN/APEX adapters.
- **Management plane:** secrets manager, KMS, CI/CD, infrastructure-as-code, image signing, SBOM/provenance verification and backup/restore.

Deploy control, data and execution planes into separate network trust zones. Execution workers receive only short-lived, task-scoped capabilities. No execution worker receives database superuser credentials or broad tenant access.

## Release gates

1. Threat model and service data-flow review.
2. Tenant-isolation, authorization and cross-tenant negative tests.
3. SBOM, signed image, provenance and dependency vulnerability checks.
4. Load, soak, queue saturation and failure-injection tests.
5. Backup restore, regional recovery and rollback rehearsal.
6. SLOs, alerts, on-call ownership and cost budgets.
7. End-to-end tenant journey from identity setup to evidence export.
8. Independent security review and production approval.

## Known implementation gaps

- Only the initial API, console shell, database queue, diagnostic worker and first D1–D3 checks exist in code today.
- The 15 services are target boundaries, not 15 deployed daemons.
- No model gateway credentials, live agent model execution, MAML source integration, isolated sandbox, full D4–D12 adapters, full APEX runners, immutable evidence object store or production observability backend are configured.
- The 12D diagnostic framework is a capability contract. It is not evidence of 12 working diagnostic dimensions.
- MAML internals must be integrated from its authoritative specification rather than guessed.
