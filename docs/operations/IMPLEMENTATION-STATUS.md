# Implementation status

## Implemented in the foundation branch
- Next.js/React console shell and initial responsive navigation/dashboard.
- NestJS API bootstrap with health and platform capability endpoints.
- Typed run-event and diagnostic contracts.
- Sixteen specialist role definitions.
- D1–D12 capability registry contract; all entries explicitly experimental until real adapters and conformance tests exist.
- Workflow run state machine.
- Repair acceptance gate requiring reproduction, tests, security checks, independent verifier, patch hash and pinned source revision.
- Initial PostgreSQL schema with tenant-scoped records and row-level security policies.
- Tenant/autonomy policy evaluator with deny-by-default boundaries.
- CI workflow bootstrap.

## Not implemented yet
Persistent API repositories and migrations execution; identity/OIDC; SCM OAuth and webhook verification; live event transport; model gateway and actual agent execution; durable Temporal workflows; real language/debugger adapters; sandbox provisioning; APEX modality runners; evidence object storage; approvals UI; integrations; infrastructure deployment; production observability.

Do not expose planned capabilities as available product features until implementation and acceptance tests pass.
