import { DIAGNOSTIC_DIMENSIONS, type CapabilityAdapter, type DiagnosticDimension } from '../../../packages/contracts/src/diagnostics';

const IMPLEMENTED: Partial<Record<DiagnosticDimension, {
  id: string;
  requiredTools: string[];
  evidenceTypes: string[];
  limitations: string[];
}>> = {
  D1_SOURCE_REPOSITORY: {
    id: 'github-repository-inventory',
    requiredTools: ['github-app'],
    evidenceTypes: ['repository_tree', 'commit_metadata', 'revision_reference'],
    limitations: [
      'Experimental bounded repository inventory only; no complete history, blame, diff intelligence or language coverage.',
      'Large files, submodules, LFS content and unsupported file formats are omitted.'
    ]
  },
  D2_SYNTAX_GRAMMAR: {
    id: 'typescript-javascript-parser',
    requiredTools: ['typescript-parser'],
    evidenceTypes: ['parser_diagnostic', 'source_location'],
    limitations: [
      'Experimental TypeScript/JavaScript syntax parsing only; no compiler type checking or semantic analysis.',
      'Only bounded source files retrieved from the pinned revision are inspected.'
    ]
  },
  D3_SEMANTICS_TYPES: {
    id: 'typescript-semantic-typecheck',
    requiredTools: ['typescript-compiler', 'bounded-source-retrieval'],
    evidenceTypes: ['type_diagnostic', 'semantic_diagnostic', 'source_location'],
    limitations: [
      'Experimental bounded in-memory TypeScript/JavaScript semantic checks; project tsconfig and external package declarations are not loaded.',
      'Missing external module/type declaration diagnostics are excluded; this is not a complete project build.'
    ]
  },
  D4_CONTROL_DATA_FLOW: {
    id: 'intra-file-source-to-sink-dataflow',
    requiredTools: ['typescript-ast', 'bounded-source-retrieval'],
    evidenceTypes: ['taint_flow_finding', 'source_to_sink_path', 'source_location'],
    limitations: [
      'Experimental intra-file taint heuristic; no full CFG, call graph, interprocedural propagation or symbolic execution.',
      'Sanitizer recognition is incomplete and findings require human review.'
    ]
  },
  D6_CONCURRENCY_DISTRIBUTION: {
    id: 'static-concurrency-ordering-audit',
    requiredTools: ['typescript-ast', 'bounded-source-retrieval'],
    evidenceTypes: ['unawaited_async_operation', 'async_callback_ordering', 'unobserved_event_handler'],
    limitations: [
      'Experimental static async-ordering heuristics; no race detector, thread/lock graph, distributed trace or fault injection.',
      'Promise-returning API names are heuristic and findings require human review.'
    ]
  },
  D7_MEMORY_RESOURCES: {
    id: 'static-resource-lifecycle-audit',
    requiredTools: ['typescript-ast', 'bounded-source-retrieval'],
    evidenceTypes: ['timer_cleanup_pattern', 'listener_cleanup_pattern', 'worker_lifecycle_pattern', 'stream_cleanup_pattern'],
    limitations: [
      'Experimental same-file resource lifecycle counting only; no heap profiling, sanitizer, CPU/GPU or I/O telemetry.',
      'Cleanup in another module or framework lifecycle may not be recognised; findings require human review.'
    ]
  },
  D8_BINARY_ABI_INSTRUCTIONS: {
    id: 'binary-format-header-inspector',
    requiredTools: ['bounded-github-binary-blob-retrieval'],
    evidenceTypes: ['binary_format', 'architecture_metadata', 'bitness', 'endianness'],
    limitations: [
      'Experimental ELF, PE, Mach-O and WebAssembly header inspection only; no disassembly, symbols, relocations, ABI compatibility or instruction analysis.',
      'Binary files are not executed; only bounded artifacts from the pinned revision are inspected.'
    ]
  },
  D10_CRYPTOGRAPHY: {
    id: 'static-cryptography-pattern-audit',
    requiredTools: ['bounded-source-retrieval', 'cryptographic-pattern-rules'],
    evidenceTypes: ['cryptographic_api_pattern', 'algorithm_pattern', 'nonce_iv_pattern'],
    limitations: [
      'Static pattern inspection only; no known-answer vectors, fuzzing, entropy analysis, constant-time execution review or certification.',
      'A clean result does not establish cryptographic correctness.'
    ]
  },
  D11_CLOCK_TEMPORAL: {
    id: 'static-clock-temporal-pattern-audit',
    requiredTools: ['bounded-source-retrieval', 'temporal-pattern-rules'],
    evidenceTypes: ['wall_clock_duration_pattern', 'timezone_ambiguity_pattern'],
    limitations: [
      'Static pattern inspection only; no clock drift, NTP/PTP telemetry, distributed trace correlation or deterministic replay.',
      'A clean result does not establish temporal correctness.'
    ]
  },
  D12_INFRASTRUCTURE_SECURITY: {
    id: 'static-infrastructure-security-suite',
    requiredTools: ['bounded-source-retrieval', 'static-pattern-rules'],
    evidenceTypes: ['secret_pattern_fingerprint', 'package_manifest', 'lockfile_consistency', 'pipeline_hardening', 'runtime_security_pattern', 'infra_policy_pattern', 'public_ingress', 'container_isolation_pattern'],
    limitations: [
      'Experimental static source checks only; no live infrastructure, IAM, network, vulnerability database, SBOM or runtime inspection.',
      'No source code is executed and a clean scan does not prove security.'
    ]
  }
};

const baseline: CapabilityAdapter[] = DIAGNOSTIC_DIMENSIONS.map((dimension) => {
  const implementation = IMPLEMENTED[dimension];
  return {
    id: implementation?.id ?? `contract-only:${dimension.toLowerCase()}`,
    dimension,
    version: '0.2.0',
    support: implementation ? 'experimental' : 'unsupported',
    requiredTools: implementation?.requiredTools ?? [],
    evidenceTypes: implementation?.evidenceTypes ?? [],
    limitations: implementation?.limitations ?? ['No executable adapter is registered for this canonical dimension.']
  };
});

export class CapabilityRegistry {
  list(): readonly CapabilityAdapter[] { return baseline; }
  forDimension(dimension: DiagnosticDimension): CapabilityAdapter[] {
    return baseline.filter((adapter) => adapter.dimension === dimension);
  }
}
