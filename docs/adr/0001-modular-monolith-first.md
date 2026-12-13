# ADR-0001: Modular monolith first

- Status: Accepted for MVP baseline.
- Decision: Start with a modular control plane and separately isolated execution workers. Extract services when load, trust boundaries or independent deployment justify it.
- Rationale: Premature microservices increase operational burden before contracts stabilize.
- Consequences: Enforce module boundaries; keep sandbox execution out of the API process; measure before splitting.
