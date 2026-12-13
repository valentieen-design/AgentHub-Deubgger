# Twelve-dimensional diagnostic model

The canonical dimension mapping follows the AgentHub Omega TITAN Enterprise Architecture Blueprint v1.0 (12 December 2026). A dimension is a coverage contract, not proof that an adapter exists.

1. **D1 Source/repository:** files, history, dependencies and diffs. Evidence may include repository trees, commit metadata and changed-file maps.
2. **D2 Syntax/grammar:** lexing, parsing and malformed constructs. Evidence may include parser diagnostics, ASTs and syntax trees.
3. **D3 Semantics/types:** type errors, undefined behaviour and contracts. Evidence may include type checking, semantic analysis and compiler warnings.
4. **D4 Control/data flow:** branches, taint and data dependencies. Evidence may include CFG, DFG, call graphs and symbolic analysis.
5. **D5 Runtime:** exceptions, crashes, state and outputs. Evidence may include traces, logs, breakpoints, instrumentation and replay.
6. **D6 Concurrency/distribution:** races, deadlocks, ordering and consistency. Evidence may include thread traces, lock graphs, distributed traces and fault injection.
7. **D7 Memory/resources:** leaks, corruption, allocation, CPU/GPU and I/O. Evidence may include sanitizers, profilers and resource telemetry.
8. **D8 Binary/ABI/instructions:** object files, symbols and machine instructions. Evidence may include format parsing, disassembly, symbolication and ABI checks.
9. **D9 Hardware/firmware:** MCU, drivers, boot, buses and FPGA/RTL. Evidence may include JTAG/SWD, emulators, logic analysers and HDL tools.
10. **D10 Cryptography:** algorithm implementation, protocol use and key handling. Evidence may include known-answer vectors, fuzzing, constant-time review and crypto inventory.
11. **D11 Clock/temporal:** clock drift, timers, event ordering and timeouts. Evidence may include monotonic-clock checks, NTP/PTP telemetry and trace correlation.
12. **D12 Infrastructure/security:** network, containers, IAM, deployment and supply chain. Evidence may include topology, policy, SBOM, vulnerability scans, provenance and runtime configuration.

## Coverage rules

- The canonical dimension IDs and names are defined in `packages/contracts/src/diagnostics.ts`.
- Every adapter declares inputs, required tools, isolation profile, evidence outputs, limitations and conformance tests.
- A registry entry is not an implementation. Unsupported dimensions must remain explicitly unsupported.
- Every finding is bound to an immutable source revision and has evidence references, severity, confidence and limitations.
- Cross-dimensional correlation may link findings, but must not silently relabel the originating evidence.
- Static source checks do not imply runtime, hardware, cryptographic certification or automated repair coverage.

## Current repository coverage

- **D1:** bounded GitHub repository inventory and revision-reference validation (experimental).
- **D2:** TypeScript/JavaScript parser diagnostics (experimental).
- **D3:** bounded in-memory TypeScript/JavaScript semantic type checks (experimental; project tsconfig and external package declarations are not loaded).
- **D4:** intra-file request-input-to-sensitive-sink taint heuristics (experimental; no full CFG, call graph or interprocedural analysis).
- **D6:** static async-ordering and unobserved-promise heuristics (experimental; no race detector, lock graph or distributed trace).
- **D7:** same-file timer, listener, worker, socket and stream cleanup heuristics (experimental; no heap profiling or runtime resource telemetry).
- **D8:** bounded ELF, PE, Mach-O and WebAssembly header metadata inspection (experimental; no disassembly, symbolication or ABI compatibility analysis).
- **D10:** static cryptographic algorithm/API misuse patterns (experimental; no vectors, fuzzing or certification).
- **D11:** static wall-clock, timezone and date-parsing patterns (experimental; no live clock telemetry).
- **D12:** static package-manifest, lockfile, secret-pattern, pipeline/container, infrastructure-as-code and runtime-security checks (experimental).
- **Cross-cutting accessibility:** a separate JSX accessibility heuristic. It is not D8 binary/ABI coverage.
- **D5, D8–D9:** no executable adapters are currently registered. D9 requires an isolated hardware/emulator integration and compatible target access.
- The separate remote sandbox runner is not implemented. Static checks do not execute repository code.

Coverage levels must be assigned per language, version, operating system and architecture. A target is labelled only at the highest level actually tested. A clean static scan is not proof of build, runtime correctness or security.
