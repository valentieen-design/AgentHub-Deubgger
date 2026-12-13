# Agent runtime

Own model-provider adapters, supervisor and specialist-agent lifecycle, context assembly, structured outputs and tool-call mediation. Agents receive scoped capabilities, not ambient credentials. Record model, prompt and tool versions for every run.

## Model gateway foundation

- A provider-neutral `ModelGateway` validates message count, context size, output-token limits and temperature before calling a provider.
- The initial `openai-compatible` adapter supports chat-completions endpoints over HTTPS (HTTP is allowed only for loopback development).
- API keys remain server-side. Provider error bodies are not returned, and request failures are reduced to stable error codes.
- Tool calling is deliberately disabled in this first adapter. The gateway is not yet wired to agent orchestration or the console.
- Configure `AGENTHUB_MODEL_PROVIDER`, `AGENTHUB_MODEL_BASE_URL`, `AGENTHUB_MODEL_API_KEY` and `AGENTHUB_MODEL_NAME` in the server environment. Never place provider credentials in `NEXT_PUBLIC_*` variables.
