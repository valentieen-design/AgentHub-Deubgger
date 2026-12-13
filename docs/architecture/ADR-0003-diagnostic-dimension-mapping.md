# ADR-0003: Resolve the 12D diagnostic dimension mapping before adding D9–D12 adapters

- Status: Proposed, unresolved
- Date: 2026-12-13

## Context

The repository contains two incompatible descriptions of the diagnostic dimensions.

- `docs/architecture/12D-DIAGNOSTIC-MODEL.md` assigns D8 to binary/ABI, D9 to network/protocol, D10 to cryptography, D11 to clock/temporal, and D12 to infrastructure/security. It assigns hardware/device interfaces to D8.
- `packages/contracts/src/diagnostics.ts` assigns D8 to binary/ABI/instructions, D9 to hardware/firmware, D10 to cryptography, D11 to clock/temporal, and D12 to infrastructure/security.

The current worker has executable D1–D8 checks, but its implementation set is not proof that every label has complete coverage. D9–D12 are registry contracts only.

## Decision

Do not implement or advertise a D9 adapter until the dimension owner resolves whether network/protocol or hardware/firmware is the intended D9 capability and where the other capability belongs. Do not silently rename persisted contract identifiers or reinterpret existing evidence.

D10–D12 labels are aligned between the two documents, but still require explicit input schemas, trusted tool boundaries, evidence contracts, deterministic fixtures, threat models and conformance tests before an adapter can be marked supported.

## Required resolution

The product/architecture owner must approve one canonical 12-dimension list. Then update the architecture document, TypeScript contract, capability registry, API schema, console labels, evidence schema and migration/versioning plan together. Existing stored dimension values must remain readable through a versioned compatibility mapping.

## Consequences

- D9 remains unsupported and must be reported as such.
- No unsupported capability is inferred from a registry entry.
- The platform must expose coverage and limitations honestly.
- This decision does not block independent improvements to dispatch recovery, tenant isolation or the existing D1–D8 adapters.
