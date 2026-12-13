import { createHmac, createHash, timingSafeEqual } from 'node:crypto';
import { consumeApprovalGrant, type ApprovalGrantQuery } from './approval-grants.js';

export type SandboxOperation = 'test' | 'build' | 'lint';

export interface SandboxExecutionRequest {
  tenantId: string;
  approvalId: string;
  resourceId: string;
  executionId: string;
  workerId: string;
  sourceRevision: string;
  sourceBundleUrl: string;
  sourceBundleSha256: string;
  imageDigest: string;
  operation: SandboxOperation;
}

export interface SandboxLimits {
  cpuMillis: number;
  memoryMiB: number;
  pids: number;
  timeoutSeconds: number;
  diskMiB: number;
}

export interface SandboxAttestation {
  approvalId: string;
  resourceId: string;
  executionDigest: string;
  workerId: string;
  executionId: string;
  tenantId: string;
  sourceRevision: string;
  sourceBundleSha256: string;
  imageDigest: string;
  operation: SandboxOperation;
  startedAt: string;
  finishedAt: string;
  exitCode: number;
  stdoutSha256: string;
  stderrSha256: string;
  sandboxProfile: 'agenthub-untrusted-v1';
  networkEgress: false;
  readOnlyRootFilesystem: false;
  hostMounts: false;
  privileged: false;
  allCapabilitiesDropped: true;
}

interface SignedAttestation {
  attestation: SandboxAttestation;
  signature: string;
}

export interface VerifiedSandboxAttestation extends SandboxAttestation {
  signature: string;
}

export interface SandboxExecutorConfig {
  endpoint: string;
  bearerToken: string;
  attestationKey: string;
  imageDigest: string;
  artifactHosts: string[];
  limits: SandboxLimits;
}

export interface SandboxExecutorDependencies {
  database: ApprovalGrantQuery;
  fetcher?: typeof fetch;
}

export class SandboxExecutionError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'SandboxExecutionError';
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256 = /^[a-f0-9]{64}$/;
const IMAGE_DIGEST = /^sha256:[a-f0-9]{64}$/;
const REVISION = /^[a-f0-9]{40,64}$/i;
const MAX_TIMEOUT_SECONDS = 900;

function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  const object = value as Record<string, unknown>;
  return '{' + Object.keys(object).sort().map((key) => JSON.stringify(key) + ':' + canonical(object[key])).join(',') + '}';
}

function validLimits(limits: SandboxLimits): boolean {
  return Number.isInteger(limits.cpuMillis) && limits.cpuMillis >= 100 && limits.cpuMillis <= 4000
    && Number.isInteger(limits.memoryMiB) && limits.memoryMiB >= 128 && limits.memoryMiB <= 8192
    && Number.isInteger(limits.pids) && limits.pids >= 16 && limits.pids <= 512
    && Number.isInteger(limits.timeoutSeconds) && limits.timeoutSeconds >= 1 && limits.timeoutSeconds <= MAX_TIMEOUT_SECONDS
    && Number.isInteger(limits.diskMiB) && limits.diskMiB >= 128 && limits.diskMiB <= 4096;
}

function validateRequest(input: SandboxExecutionRequest, config: SandboxExecutorConfig): void {
  if (!UUID.test(input.tenantId) || !UUID.test(input.approvalId) || !UUID.test(input.executionId)) {
    throw new SandboxExecutionError('SANDBOX_INVALID_IDENTITY');
  }
  if (!input.workerId || input.workerId.length > 128 || !input.resourceId || input.resourceId.length > 256) {
    throw new SandboxExecutionError('SANDBOX_INVALID_RESOURCE');
  }
  if (!REVISION.test(input.sourceRevision) || !SHA256.test(input.sourceBundleSha256)) {
    throw new SandboxExecutionError('SANDBOX_SOURCE_NOT_PINNED');
  }
  if (!IMAGE_DIGEST.test(input.imageDigest) || input.imageDigest !== config.imageDigest) {
    throw new SandboxExecutionError('SANDBOX_IMAGE_NOT_PINNED');
  }
  if (!['test', 'build', 'lint'].includes(input.operation)) {
    throw new SandboxExecutionError('SANDBOX_OPERATION_NOT_ALLOWED');
  }
  let sourceUrl: URL;
  try { sourceUrl = new URL(input.sourceBundleUrl); } catch { throw new SandboxExecutionError('SANDBOX_SOURCE_URL_INVALID'); }
  if (sourceUrl.protocol !== 'https:' || sourceUrl.username || sourceUrl.password) {
    throw new SandboxExecutionError('SANDBOX_SOURCE_URL_MUST_USE_HTTPS');
  }
  if (!config.artifactHosts.length || !config.artifactHosts.includes(sourceUrl.hostname.toLowerCase())) {
    throw new SandboxExecutionError('SANDBOX_SOURCE_URL_NOT_ALLOWLISTED');
  }
  let endpoint: URL;
  try { endpoint = new URL(config.endpoint); } catch { throw new SandboxExecutionError('SANDBOX_ENDPOINT_INVALID'); }
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash
    || !config.bearerToken || config.bearerToken.length < 16 || !config.attestationKey || Buffer.byteLength(config.attestationKey) < 32) {
    throw new SandboxExecutionError('SANDBOX_ENDPOINT_NOT_SECURELY_CONFIGURED');
  }
  if (!validLimits(config.limits)) throw new SandboxExecutionError('SANDBOX_RESOURCE_LIMITS_INVALID');
}


async function readBoundedBody(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) throw new SandboxExecutionError('SANDBOX_ATTESTATION_BODY_MISSING_GRANT_CONSUMED');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new SandboxExecutionError('SANDBOX_ATTESTATION_TOO_LARGE_GRANT_CONSUMED');
      }
      chunks.push(part.value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString('utf8');
}

function verifyAttestation(signed: SignedAttestation, expected: SandboxExecutionRequest, executionDigest: string, key: string): VerifiedSandboxAttestation {
  const attestation = signed?.attestation;
  if (!attestation || typeof signed.signature !== 'string' || !/^[a-f0-9]{64}$/i.test(signed.signature)) {
    throw new SandboxExecutionError('SANDBOX_ATTESTATION_MISSING');
  }
  const expectedSignature = createHmac('sha256', key).update(canonical(attestation)).digest();
  const suppliedSignature = Buffer.from(signed.signature, 'hex');
  if (suppliedSignature.length !== expectedSignature.length || !timingSafeEqual(expectedSignature, suppliedSignature)) {
    throw new SandboxExecutionError('SANDBOX_ATTESTATION_SIGNATURE_INVALID');
  }
  if (attestation.approvalId !== expected.approvalId || attestation.resourceId !== expected.resourceId
    || attestation.executionDigest !== executionDigest
    || attestation.workerId !== expected.workerId
    || attestation.executionId !== expected.executionId || attestation.tenantId !== expected.tenantId
    || attestation.sourceRevision !== expected.sourceRevision
    || attestation.sourceBundleSha256 !== expected.sourceBundleSha256
    || attestation.imageDigest !== expected.imageDigest || attestation.operation !== expected.operation) {
    throw new SandboxExecutionError('SANDBOX_ATTESTATION_BINDING_MISMATCH');
  }
  if (attestation.sandboxProfile !== 'agenthub-untrusted-v1' || attestation.networkEgress !== false
    || attestation.readOnlyRootFilesystem !== false || attestation.hostMounts !== false
    || attestation.privileged !== false || attestation.allCapabilitiesDropped !== true) {
    throw new SandboxExecutionError('SANDBOX_ISOLATION_REQUIREMENTS_NOT_MET');
  }
  const start = Date.parse(attestation.startedAt);
  const finish = Date.parse(attestation.finishedAt);
  if (!Number.isFinite(start) || !Number.isFinite(finish) || finish < start
    || finish - start > 15 * 60 * 1000 || !Number.isInteger(attestation.exitCode)
    || attestation.exitCode < 0 || attestation.exitCode > 255
    || !SHA256.test(attestation.stdoutSha256) || !SHA256.test(attestation.stderrSha256)) {
    throw new SandboxExecutionError('SANDBOX_ATTESTATION_FIELDS_INVALID');
  }
  return { ...attestation, signature: signed.signature };
}

export function digestSandboxRequest(input: SandboxExecutionRequest, imageDigest: string, limits: SandboxLimits): string {
  return createHash('sha256').update(canonical({
    tenantId: input.tenantId,
    approvalId: input.approvalId,
    resourceId: input.resourceId,
    executionId: input.executionId,
    sourceRevision: input.sourceRevision,
    sourceBundleUrl: input.sourceBundleUrl,
    sourceBundleSha256: input.sourceBundleSha256,
    imageDigest,
    operation: input.operation,
    limits
  })).digest('hex');
}

/**
 * Consumes the human approval before dispatch. A retry is permitted only for
 * the same immutable execution ID and digest; the database function and runner
 * both enforce idempotency. Any changed intent is rejected.
 */
export async function executeApprovedSandbox(
  input: SandboxExecutionRequest,
  config: SandboxExecutorConfig,
  dependencies: SandboxExecutorDependencies
): Promise<VerifiedSandboxAttestation> {
  validateRequest(input, config);
  const executionDigest = digestSandboxRequest(input, config.imageDigest, config.limits);
  const consumed = await consumeApprovalGrant(dependencies.database, {
    tenantId: input.tenantId,
    approvalId: input.approvalId,
    action: 'sandbox_execute',
    resourceId: input.resourceId,
    executionId: input.executionId,
    executionDigest,
    workerId: input.workerId
  });
  if (!consumed) throw new SandboxExecutionError('SANDBOX_APPROVAL_DENIED');

  const fetcher = dependencies.fetcher ?? fetch;
  // Reconcile a prior dispatch before attempting the idempotent POST again.
  try {
    const statusResponse = await fetcher(new URL(`/v1/executions/${input.executionId}?tenantId=${encodeURIComponent(input.tenantId)}`, config.endpoint), {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
      headers: { authorization: 'Bearer ' + config.bearerToken }
    });
    if (statusResponse.status === 200) {
      const status = JSON.parse(await readBoundedBody(statusResponse, 16_384)) as {
        executionId?: string; tenantId?: string; digest?: string; state?: string; response?: SignedAttestation | null;
      };
      if (status.executionId !== input.executionId || status.tenantId !== input.tenantId || status.digest !== executionDigest) {
        throw new SandboxExecutionError('SANDBOX_STATUS_BINDING_MISMATCH_GRANT_CONSUMED');
      }
      if (status.state === 'completed' && status.response) {
        try { return verifyAttestation(status.response, input, executionDigest, config.attestationKey); }
        catch (error) {
          if (error instanceof SandboxExecutionError) throw new SandboxExecutionError(error.code + '_GRANT_CONSUMED');
          throw new SandboxExecutionError('SANDBOX_ATTESTATION_INVALID_GRANT_CONSUMED');
        }
      }
      if (status.state === 'unknown' || status.state === 'running') {
        throw new SandboxExecutionError('SANDBOX_REMOTE_EXECUTION_PENDING_GRANT_CONSUMED');
      }
      throw new SandboxExecutionError('SANDBOX_REMOTE_EXECUTION_STATE_INVALID_GRANT_CONSUMED');
    }
    if (statusResponse.status !== 404) {
      throw new SandboxExecutionError('SANDBOX_STATUS_QUERY_FAILED_GRANT_CONSUMED');
    }
  } catch (error) {
    if (error instanceof SandboxExecutionError) throw error;
    // A transient status-query outage is safe to follow with the same immutable idempotent POST.
  }
  let response: Response;
  try {
    response = await fetcher(new URL('/v1/executions', config.endpoint), {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout((config.limits.timeoutSeconds + 30) * 1000),
      headers: {
        authorization: 'Bearer ' + config.bearerToken,
        'content-type': 'application/json',
        'idempotency-key': input.executionId
      },
      body: JSON.stringify({
        ...input,
        executionDigest,
        limits: config.limits,
        isolation: {
          profile: 'agenthub-untrusted-v1',
          networkEgress: false,
          readOnlyRootFilesystem: false,
          hostMounts: false,
          privileged: false,
          allCapabilitiesDropped: true
        }
      })
    });
  } catch {
    throw new SandboxExecutionError('SANDBOX_DISPATCH_FAILED_GRANT_CONSUMED');
  }
  if (!response.ok) throw new SandboxExecutionError('SANDBOX_DISPATCH_REJECTED_GRANT_CONSUMED');
  const declaredLength = Number(response.headers.get('content-length') ?? '0');
  if (Number.isFinite(declaredLength) && declaredLength > 16_384) {
    throw new SandboxExecutionError('SANDBOX_ATTESTATION_TOO_LARGE_GRANT_CONSUMED');
  }
  let signed: SignedAttestation;
  try {
    signed = JSON.parse(await readBoundedBody(response, 16_384)) as SignedAttestation;
  } catch (error) {
    if (error instanceof SandboxExecutionError) throw error;
    throw new SandboxExecutionError('SANDBOX_ATTESTATION_UNREADABLE_GRANT_CONSUMED');
  }
  try {
    return verifyAttestation(signed, input, executionDigest, config.attestationKey);
  } catch (error) {
    if (error instanceof SandboxExecutionError) {
      throw new SandboxExecutionError(error.code + '_GRANT_CONSUMED');
    }
    throw new SandboxExecutionError('SANDBOX_ATTESTATION_INVALID_GRANT_CONSUMED');
  }
}

export type SandboxReconciliationResult =
  | { state: 'not_found' | 'running' | 'unknown' }
  | { state: 'completed'; attestation: VerifiedSandboxAttestation };

export async function reconcileSandboxExecution(
  input: SandboxExecutionRequest,
  config: SandboxExecutorConfig,
  fetcher: typeof fetch = fetch
): Promise<SandboxReconciliationResult> {
  validateRequest(input, config);
  const executionDigest = digestSandboxRequest(input, config.imageDigest, config.limits);
  const response = await fetcher(
    new URL(`/v1/executions/${input.executionId}?tenantId=${encodeURIComponent(input.tenantId)}`, config.endpoint),
    { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(10_000),
      headers: { authorization: 'Bearer ' + config.bearerToken } }
  );
  if (response.status === 404) return { state: 'not_found' };
  if (response.status !== 200) throw new SandboxExecutionError('SANDBOX_RECONCILIATION_QUERY_FAILED');
  const status = JSON.parse(await readBoundedBody(response, 16_384)) as {
    executionId?: string; tenantId?: string; digest?: string; state?: string; response?: SignedAttestation | null;
  };
  if (status.executionId !== input.executionId || status.tenantId !== input.tenantId || status.digest !== executionDigest) {
    throw new SandboxExecutionError('SANDBOX_RECONCILIATION_BINDING_MISMATCH');
  }
  if (status.state === 'running') return { state: 'running' };
  if (status.state === 'unknown') return { state: 'unknown' };
  if (status.state !== 'completed' || !status.response?.attestation) {
    throw new SandboxExecutionError('SANDBOX_RECONCILIATION_STATE_INVALID');
  }
  const expected = { ...input, workerId: status.response.attestation.workerId };
  return { state: 'completed', attestation: verifyAttestation(status.response, expected, executionDigest, config.attestationKey) };
}
