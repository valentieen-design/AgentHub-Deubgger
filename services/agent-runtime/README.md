# Agent runtime

Own model-provider adapters, supervisor and specialist-agent lifecycle, context assembly, structured outputs and tool-call mediation. Agents receive scoped capabilities, not ambient credentials. Record model, prompt and tool versions for every run.

## Model gateway foundation

- A provider-neutral `ModelGateway` validates message count, context size, output-token limits and temperature before calling a provider.
- The initial `openai-compatible` adapter supports chat-completions endpoints over HTTPS (HTTP is allowed only for loopback development).
- API keys remain server-side. Provider error bodies are not returned, and request failures are reduced to stable error codes.
- Tool calling is deliberately disabled in the provider adapter. The gateway is now consumed by a bounded supervisor runtime.

## Supervisor runtime

- The supervisor asks the configured model for a versioned JSON task graph using only the registered specialist IDs.
- Plans are validated for schema, allowed agents, task count, objective size, dependency integrity and cycles before any handler is called.
- Execution is sequential and dependency-aware. A specialist must have an explicitly registered server-side handler; model output cannot name tools, credentials or permissions.
- Each handler receives the run ID, its task, read-only dependency outputs and an abort signal bounded by the remaining run budget.
- Missing handlers, invalid output and exhausted budgets fail closed. This runtime does not grant shell, repository-write, deployment or secret-read access.
- This is an execution primitive, not yet connected to the API run lifecycle, durable queue, worker process or console. No production model credentials or specialist handlers are configured by this change.

Configure `AGENTHUB_MODEL_PROVIDER`, `AGENTHUB_MODEL_BASE_URL`, `AGENTHUB_MODEL_API_KEY` and `AGENTHUB_MODEL_NAME` in the server environment. Never place provider credentials in `NEXT_PUBLIC_*` variables.
