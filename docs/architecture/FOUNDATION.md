# AgentHub — Foundation Architecture

Status: bootstrap specification. This repository is being built in staged, verifiable increments.

## Architecture principles

1. Evidence before diagnosis; reproduction before repair.
2. Specialist agents operate through typed contracts and least-privilege tools.
3. Untrusted code executes only in isolated, resource-limited workers.
4. Repairs are proposed as patches, independently tested, and approval-gated.
5. Every run produces an auditable report with provenance and residual risk.
6. Capability support is explicit and benchmarked; no claim of universal language or hardware coverage.

## Initial platform boundaries

- `apps/console`: user-facing workspace and operational UI.
- `apps/api`: authenticated control-plane API.
- `services/orchestrator`: durable workflow coordination.
- `services/agent-runtime`: model and specialist-agent execution.
- `services/debugger`: diagnostic planning, tool adapters, repair verification.
- `workers/sandbox-runner`: isolated build and reproduction jobs.
- `packages/contracts`: shared API and event contracts.
- `packages/policy`: authorization and autonomy policy.
- `infra`: reproducible local and production infrastructure.

## Safety boundary

The initial release is advisory and patch-oriented. No autonomous production deployment, unrestricted network access, credential exposure, or direct host execution is permitted.
