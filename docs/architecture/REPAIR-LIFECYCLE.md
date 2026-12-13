# Repair lifecycle

1. Authenticate, authorize and create immutable run ID.
2. Pin commit, toolchain, lockfiles and relevant configuration.
3. Triage failure and select supported adapters.
4. Reproduce in disposable sandbox with resource and network policy.
5. Correlate deterministic output into an evidence graph.
6. Propose minimal patch with rationale and affected-file list.
7. Independently rerun reproduction, tests, static analysis and security checks.
8. Apply risk policy and approval requirements.
9. Publish branch or pull request only after explicit authorization.
10. Report evidence, tool versions, patch hash, outcomes, approvals and residual risks.
11. Preserve rollback path and stop on policy violations.

A repair is successful only when acceptance checks pass. Model confidence is not verification evidence.
