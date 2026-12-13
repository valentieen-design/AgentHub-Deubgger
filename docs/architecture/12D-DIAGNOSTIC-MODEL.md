# Twelve-dimensional diagnostic model

The 12D label is an organizing model, not a claim of universal understanding.

1. Source and language semantics: parsers, type systems and compiler diagnostics.
2. Build and dependency graph: reproducible builds, lockfiles and toolchain provenance.
3. Runtime behavior: traces, logs, exceptions, profiling and replay.
4. Memory and resources: allocation, leaks, bounds, CPU and I/O.
5. Concurrency and distributed systems: races, deadlocks, ordering and consistency.
6. Temporal and clock behavior: monotonic vs wall clocks, zones, drift and scheduling.
7. Binary and ABI: object formats, symbols, calling conventions and disassembly.
8. Hardware and device interfaces: emulation, firmware adapters and hardware-in-loop.
9. Network and protocol: packet traces, protocol state and fault injection.
10. Cryptographic implementation: misuse detection, known-answer tests and side-channel tooling; no implied formal certification.
11. Configuration and infrastructure: IaC, secrets references, policy and deployment topology.
12. Security and supply chain: threat analysis, SBOM, provenance and vulnerability checks.

Every adapter declares inputs, required tools, isolation profile, evidence outputs, blind spots and conformance tests. Unsupported cases return explicit limitations.
