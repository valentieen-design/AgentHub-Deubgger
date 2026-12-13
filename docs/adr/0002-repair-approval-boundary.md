# ADR-0002: Verified, approval-gated repairs

- Status: Accepted for MVP baseline.
- Decision: Agent patches are untrusted proposals. An independent verifier runs required checks. External repository writes require explicit user authorization.
- Consequences: Store evidence, patch hashes, approval identity and verification results. Autonomous production deployment is excluded from the initial release.
