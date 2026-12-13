export const DIAGNOSTIC_DIMENSIONS = ['D1_SOURCE_REPOSITORY','D2_SYNTAX_GRAMMAR','D3_SEMANTICS_TYPES','D4_CONTROL_DATA_FLOW','D5_RUNTIME','D6_CONCURRENCY_DISTRIBUTION','D7_MEMORY_RESOURCES','D8_BINARY_ABI_INSTRUCTIONS','D9_HARDWARE_FIRMWARE','D10_CRYPTOGRAPHY','D11_CLOCK_TEMPORAL','D12_INFRASTRUCTURE_SECURITY'] as const;
export type DiagnosticDimension = typeof DIAGNOSTIC_DIMENSIONS[number];
export type SupportLevel = 'experimental' | 'supported' | 'unsupported';
export interface CapabilityAdapter { id: string; dimension: DiagnosticDimension; version: string; support: SupportLevel; requiredTools: string[]; evidenceTypes: string[]; limitations: string[] }
export interface Finding { id: string; dimension: DiagnosticDimension; title: string; severity: 'info'|'low'|'medium'|'high'|'critical'; evidenceRefs: string[]; confidence: number; limitations: string[] }
