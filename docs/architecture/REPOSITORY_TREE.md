# AgentHub repository layout

This is the proposed monorepo layout. Directories become implementation commitments only when their code, tests, configuration, telemetry and runbooks are added.

```text
AgentHub-Deubgger/
├── apps/
│   ├── console/                 # React/TypeScript workspace UI
│   │   ├── src/app/
│   │   ├── src/components/
│   │   ├── src/features/
│   │   ├── src/hooks/
│   │   ├── src/lib/
│   │   └── tests/
│   └── api/                     # Authenticated control-plane API
│       ├── src/modules/
│       ├── src/middleware/
│       ├── src/routes/
│       └── tests/
├── services/
│   ├── orchestrator/            # Durable workflows, DAGs, retries
│   ├── agent-runtime/           # Supervisor, specialists, model router
│   └── debugger/                # 12D diagnosis, adapters, repair verifier
├── workers/
│   └── sandbox-runner/          # Disposable isolated execution workers
├── packages/
│   ├── contracts/               # Versioned API and event schemas
│   ├── policy/                  # RBAC, tool scopes, autonomy gates
│   ├── observability/           # OpenTelemetry conventions
│   ├── sdk/                     # Typed client SDK
│   └── config/                  # Shared validated configuration
├── infra/
│   ├── local/
│   ├── containers/
│   ├── kubernetes/
│   └── terraform/
├── docs/
│   ├── architecture/
│   ├── adr/
│   ├── security/
│   ├── api/
│   ├── operations/
│   └── product/
├── tests/
│   ├── contract/
│   ├── integration/
│   ├── e2e/
│   ├── security/
│   ├── performance/
│   └── acceptance/
├── .github/
│   └── workflows/
├── scripts/
├── package.json
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── .editorconfig
├── .gitignore
└── README.md
```

## Runtime boundaries

- The control plane handles identity, tenancy, project metadata, policy, orchestration and user interaction.
- The execution plane runs untrusted builds and tests in isolated workers. It never shares the API process or ambient credentials.
- The debugger coordinates deterministic analyzers and specialist agents. It records evidence and proposes patches.
- The verifier independently reproduces and tests proposed changes.
- Repository writes and deployment actions require explicit policy authorization.

## Initial build sequence

1. Workspace and contracts.
2. Console shell and API health surface.
3. Identity, tenancy and project/repository records.
4. Run lifecycle and event timeline.
5. Agent supervisor and read-only tool gateway.
6. Isolated reproduction worker.
7. Debugger adapters and evidence report.
8. Patch proposal and independent verification.
9. SCM pull-request workflow with approval.
