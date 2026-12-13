# AgentHub zero-cost operating policy

## Non-negotiable rule

No paid infrastructure, SaaS subscription, API usage, integration, domain, storage, backup, traffic add-on or third-party assessment may be purchased or enabled without a separate explicit approval of its price. Keep this policy in force across development, CI, staging and production.

## Current implementation constraints

- Hetzner Cloud is a paid provider. The runner host cannot be provisioned for free through Hetzner. Terraform now has `enable_paid_resources = false` by default and blocks every Hetzner resource unless the variable is explicitly enabled.
- Do not enable that variable, run `terraform apply`, or create any Hetzner resource under the zero-cost requirement.
- GitHub Actions hosted runners have usage limits and plan-dependent allowances. Keep workflows within the account's included allowance; do not add paid runners or larger machines.
- Use open-source components with permissive licences where practical. Pin versions and verify licences before adoption.
- Prefer local development, reproducible containers and user-owned hardware for integration testing. A self-hosted runner is not economically free if it adds electricity, hardware, network or maintenance costs.
- Use local PostgreSQL and local test services for CI. Do not introduce paid managed databases, queues, observability, secrets managers or hosted VPN products.
- Use standard TLS tooling and open-source WireGuard where compatible, but account for the cost of any public IP, hosted endpoint, certificate validation service or egress.
- Use free certificate issuance only where the chosen domain, validation method and renewal path genuinely qualify. Never treat certificate issuance as proof that private networking is free.
- Do not add paid AI model APIs. Use deterministic local fixtures and mock adapters in CI. Any optional external model integration must be disabled by default and clearly marked as potentially billable.
- Avoid integrations that require a paid tier, usage-based billing, credit card, trial conversion or paid overage. A free trial is not a free long-term dependency.

## Integration design

Every external integration must have:
1. An adapter interface and a local fake implementation.
2. An explicit feature flag, disabled by default.
3. Documented licence, free-tier limits, data handling and operational dependencies.
4. A CI test that runs without credentials or external paid services.
5. A clear failure mode when credentials or the service are absent.
6. No silent fallback to a billable endpoint.

## What zero-cost can and cannot mean

The repository, open-source dependencies, local test stack and included GitHub CI allowance can be operated without adding a new infrastructure bill, subject to the user's existing account limits and hardware.

A continuously available, dedicated hardened Linux host for untrusted execution is not realistically available at zero cost with the proposed Hetzner design. Under this policy, AgentHub can continue repository development and local isolated testing, but production-grade remote execution remains disabled until either suitable existing hardware is provided or a separately approved host is funded.

## Release gate

Do not label the runner production-ready until host hardening, runtime image pinning, AppArmor enforcement, private transport, secrets, adversarial tests and an independent security assessment have all been completed and evidenced. A passing repository CI run does not satisfy these host-level gates.
