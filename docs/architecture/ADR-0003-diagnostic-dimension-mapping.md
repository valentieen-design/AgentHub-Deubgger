# ADR-0003: Canonical 12D diagnostic dimension mapping

- Status: Accepted
- Date: 2026-12-13
- Source of truth: AgentHub Omega TITAN Enterprise Architecture Blueprint v1.0, section 3, page 6.

## Context

The repository architecture note had drifted from the original AgentHub blueprint. It assigned hardware/firmware to D8 and network/protocol to D9, while the blueprint and TypeScript contract assign D8 to binary/ABI/instructions and D9 to hardware/firmware. More broadly, several existing static checks were labelled as D4–D8 despite analysing secrets, package reproducibility, CI/container hardening, runtime-security patterns and JSX accessibility.

## Decision

The original AgentHub blueprint and the canonical TypeScript contract in `packages/contracts/src/diagnostics.ts` are authoritative. The canonical mapping is:

- D1 source/repository
- D2 syntax/grammar
- D3 semantics/types
- D4 control/data flow
- D5 runtime
- D6 concurrency/distribution
- D7 memory/resources
- D8 binary/ABI/instructions
- D9 hardware/firmware
- D10 cryptography
- D11 clock/temporal
- D12 infrastructure/security

The architecture document and evidence labels must follow this mapping. Package, secret, pipeline, container and static runtime-security checks belong to D12. JSX accessibility remains a separate cross-cutting quality check; it is not D8.

## Compatibility

Previously persisted evidence may contain legacy dimension labels from the pre-ADR adapter implementation. Do not rewrite historical evidence. New evidence must include the canonical mapping version and corrected dimension. Consumers should treat legacy records as historical adapter output, not as verified coverage of the canonical dimension.

## Consequences

- D1, D2, D3, D4, D6, D7, D8, D10, D11 and D12 are experimental partial coverage only.
- Accessibility heuristics are cross-cutting and separate from the 12D registry.
- D5 and D9 remain unsupported until real adapters and conformance suites exist.
- D9 requires hardware/emulator access and cannot be represented by source-pattern matching.
- Registry entries must never imply implementation or certification.
