# Repository map

- apps/console: workspace UI, chat, run timeline and settings.
- apps/api: authenticated control-plane API.
- services/orchestrator: durable workflow state, task DAG, retries and cancellation.
- services/agent-runtime: model routing, specialist agents and tool mediation.
- services/debugger: diagnostic planning, adapters, evidence graph and repair verification.
- workers/sandbox-runner: isolated build, test and reproduction jobs.
- packages/contracts: versioned API and event schemas.
- packages/policy: authorization, autonomy and approval policy.
- packages/observability: telemetry conventions.
- packages/sdk: typed client SDK.
- infra: local, container, Kubernetes and Terraform assets.
- docs: architecture decisions, threat models, runbooks and product specifications.
- tests: cross-service contracts, security, reliability and acceptance suites.

A directory is not evidence of a working capability. Each deployable component requires a README, configuration schema, health checks, tests, telemetry, threat notes and runbook.
