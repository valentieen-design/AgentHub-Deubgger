import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import {
  digestSandboxRequest,
  executeApprovedSandbox,
  reconcileSandboxExecution,
  SandboxExecutionError,
  type SandboxAttestation,
  type SandboxExecutionRequest,
  type SandboxExecutorConfig
} from '../../services/worker/src/sandbox-executor';

const key = 'test-only-attestation-key-32-bytes-minimum';
const request: SandboxExecutionRequest = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  approvalId: '22222222-2222-4222-8222-222222222222',
  resourceId: 'project:33333333-3333-4333-8333-333333333333',
  executionId: '44444444-4444-4444-8444-444444444444',
  workerId: 'worker-test',
  sourceRevision: 'a'.repeat(40),
  sourceBundleUrl: 'https://artifacts.example.test/bundles/source.tar',
  sourceBundleSha256: 'b'.repeat(64),
  imageDigest: 'sha256:' + 'c'.repeat(64),
  operation: 'test'
};
const config: SandboxExecutorConfig = {
  endpoint: 'https://sandbox.example.test',
  bearerToken: 'test-runner-token',
  attestationKey: key,
  imageDigest: request.imageDigest,
  artifactHosts: ['artifacts.example.test'],
  limits: { cpuMillis: 1000, memoryMiB: 512, pids: 64, timeoutSeconds: 120, diskMiB: 512 }
};

function validAttestation(): SandboxAttestation {
  return {
    approvalId: request.approvalId,
    resourceId: request.resourceId,
    executionDigest: digestSandboxRequest(request, config.imageDigest, config.limits),
    workerId: request.workerId,
    executionId: request.executionId,
    tenantId: request.tenantId,
    sourceRevision: request.sourceRevision,
    sourceBundleSha256: request.sourceBundleSha256,
    imageDigest: request.imageDigest,
    operation: request.operation,
    startedAt: '2026-12-13T12:00:00.000Z',
    finishedAt: '2026-12-13T12:00:02.000Z',
    exitCode: 0,
    stdoutSha256: 'd'.repeat(64),
    stderrSha256: 'e'.repeat(64),
    sandboxProfile: 'agenthub-untrusted-v1',
    networkEgress: false,
    readOnlyRootFilesystem: false,
    hostMounts: false,
    privileged: false,
    allCapabilitiesDropped: true
  };
}

function signed(attestation: SandboxAttestation) {
  const canonical = JSON.stringify(Object.fromEntries(Object.entries(attestation).sort(([a], [b]) => a.localeCompare(b))));
  return { attestation, signature: createHmac('sha256', key).update(canonical).digest('hex') };
}

function dependencies(consumed = true, fetcher: typeof fetch = async () => new Response(JSON.stringify(signed(validAttestation())), { status: 200 }), statusFetcher?: typeof fetch) {
  const calls: string[] = [];
  return {
    calls,
    database: {
      query: async (_sql: string, values: unknown[] = []) => {
        calls.push('approval');
        assert.equal(values[0], request.tenantId);
        assert.equal(values[1], request.approvalId);
        assert.equal(values[2], 'sandbox_execute');
        return { rows: [{ consumed }] };
      }
    },
    fetcher: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method === 'GET') {
        calls.push('status');
        assert.match(new URL(String(input)).pathname, /^\/v1\/executions\//);
        assert.equal(init?.redirect, 'error');
        return statusFetcher ? statusFetcher(input as RequestInfo, init) : new Response(null, { status: 404 });
      }
      calls.push('dispatch');
      assert.equal(new URL(String(input)).pathname, '/v1/executions');
      assert.equal(init?.redirect, 'error');
      assert.equal((init?.headers as Record<string, string>)['idempotency-key'], request.executionId);
      return fetcher(input as RequestInfo, init);
    }) as typeof fetch
  };
}

test('sandbox request digest binds source, operation, image and limits', () => {
  const digest = digestSandboxRequest(request, config.imageDigest, config.limits);
  assert.match(digest, /^[a-f0-9]{64}$/);
  assert.notEqual(digest, digestSandboxRequest({ ...request, operation: 'build' }, config.imageDigest, config.limits));
  assert.notEqual(digest, digestSandboxRequest(request, config.imageDigest, { ...config.limits, cpuMillis: 2000 }));
});

test('approved sandbox consumes grant before dispatch and accepts a bound attestation', async () => {
  const deps = dependencies();
  const result = await executeApprovedSandbox(request, config, deps);
  assert.equal(result.executionId, request.executionId);
  assert.deepEqual(deps.calls, ['approval', 'status', 'dispatch']);
});

test('sandbox never dispatches when approval is absent, expired or already consumed', async () => {
  const deps = dependencies(false);
  await assert.rejects(executeApprovedSandbox(request, config, deps), (error: unknown) =>
    error instanceof SandboxExecutionError && error.code === 'SANDBOX_APPROVAL_DENIED');
  assert.deepEqual(deps.calls, ['approval']);
});

test('sandbox refuses unpinned images, mutable revisions and non-HTTPS endpoints before consuming approval', async () => {
  const deps = dependencies();
  await assert.rejects(executeApprovedSandbox(request, { ...config, imageDigest: 'latest' }, deps), /SANDBOX_IMAGE_NOT_PINNED/);
  await assert.rejects(executeApprovedSandbox({ ...request, sourceRevision: 'main' }, config, deps), /SANDBOX_SOURCE_NOT_PINNED/);
  await assert.rejects(executeApprovedSandbox(request, { ...config, endpoint: 'http://sandbox.example.test' }, deps), /SANDBOX_ENDPOINT_NOT_SECURELY_CONFIGURED/);
  assert.deepEqual(deps.calls, []);
});

test('sandbox rejects unsigned, tampered and isolation-weak attestations', async () => {
  const unsigned = dependencies(true, async () => new Response(JSON.stringify({ attestation: validAttestation(), signature: '0'.repeat(64) }), { status: 200 }));
  await assert.rejects(executeApprovedSandbox(request, config, unsigned), /SANDBOX_ATTESTATION_SIGNATURE_INVALID/);

  const weak = validAttestation();
  weak.networkEgress = true as false;
  const tampered = dependencies(true, async () => new Response(JSON.stringify(signed(weak)), { status: 200 }));
  await assert.rejects(executeApprovedSandbox(request, config, tampered), /SANDBOX_ISOLATION_REQUIREMENTS_NOT_MET/);
});

test('sandbox does not retry a consumed grant after dispatch failure', async () => {
  const deps = dependencies(true, async () => { throw new Error('connection reset'); });
  await assert.rejects(executeApprovedSandbox(request, config, deps), /SANDBOX_DISPATCH_FAILED_GRANT_CONSUMED/);
  assert.deepEqual(deps.calls, ['approval', 'status', 'dispatch']);
});

test('sandbox rejects a correctly signed attestation from a different worker', async () => {
  const mismatched = validAttestation();
  mismatched.workerId = 'another-worker';
  const deps = dependencies(true, async () => new Response(JSON.stringify(signed(mismatched)), { status: 200 }));
  await assert.rejects(executeApprovedSandbox(request, config, deps), /SANDBOX_ATTESTATION_BINDING_MISMATCH/);
});

test('sandbox rejects artifact hosts outside the configured allowlist', async () => {
  const deps = dependencies();
  await assert.rejects(
    executeApprovedSandbox({ ...request, sourceBundleUrl: 'https://attacker.example.test/source.tar' }, config, deps),
    /SANDBOX_SOURCE_URL_NOT_ALLOWLISTED/
  );
  assert.deepEqual(deps.calls, []);
});

test('sandbox rejects oversized attestation bodies', async () => {
  const deps = dependencies(true, async () => new Response('x'.repeat(16_385), { status: 200 }));
  await assert.rejects(executeApprovedSandbox(request, config, deps), /SANDBOX_ATTESTATION_UNREADABLE|SANDBOX_ATTESTATION_TOO_LARGE/);
});

test('sandbox reconciles a completed remote execution without redispatch', async () => {
  const status = {
    executionId: request.executionId,
    tenantId: request.tenantId,
    digest: digestSandboxRequest(request, config.imageDigest, config.limits),
    state: 'completed',
    response: signed(validAttestation())
  };
  const deps = dependencies(true, undefined, async () => new Response(JSON.stringify(status), { status: 200 }));
  const result = await executeApprovedSandbox(request, config, deps);
  assert.equal(result.executionId, request.executionId);
  assert.deepEqual(deps.calls, ['approval', 'status']);
});

test('sandbox refuses to redispatch an execution still running remotely', async () => {
  const status = {
    executionId: request.executionId,
    tenantId: request.tenantId,
    digest: digestSandboxRequest(request, config.imageDigest, config.limits),
    state: 'running',
    response: null
  };
  const deps = dependencies(true, undefined, async () => new Response(JSON.stringify(status), { status: 200 }));
  await assert.rejects(executeApprovedSandbox(request, config, deps), /SANDBOX_REMOTE_EXECUTION_PENDING_GRANT_CONSUMED/);
  assert.deepEqual(deps.calls, ['approval', 'status']);
});

test('reconciler verifies a completed signed runner receipt without approval or redispatch', async () => {
  const status = {
    executionId: request.executionId,
    tenantId: request.tenantId,
    digest: digestSandboxRequest(request, config.imageDigest, config.limits),
    state: 'completed',
    response: signed(validAttestation())
  };
  let calls = 0;
  const result = await reconcileSandboxExecution(request, config, async (_input, init) => {
    calls += 1;
    assert.equal(init?.method, 'GET');
    assert.equal(init?.redirect, 'error');
    return new Response(JSON.stringify(status), { status: 200 });
  });
  assert.equal(result.state, 'completed');
  if (result.state === 'completed') assert.equal(result.attestation.executionId, request.executionId);
  assert.equal(calls, 1);
});

test('reconciler leaves running, unknown and missing remote executions unresolved', async () => {
  for (const state of ['running', 'unknown'] as const) {
    const status = {
      executionId: request.executionId, tenantId: request.tenantId,
      digest: digestSandboxRequest(request, config.imageDigest, config.limits),
      state, response: null
    };
    const result = await reconcileSandboxExecution(request, config, async () => new Response(JSON.stringify(status), { status: 200 }));
    assert.equal(result.state, state);
  }
  const missing = await reconcileSandboxExecution(request, config, async () => new Response(null, { status: 404 }));
  assert.equal(missing.state, 'not_found');
});

test('reconciler rejects a completed receipt with an invalid signature or mismatched digest', async () => {
  const valid = signed(validAttestation());
  const badSignature = { ...valid, signature: '0'.repeat(64) };
  const status = {
    executionId: request.executionId, tenantId: request.tenantId,
    digest: digestSandboxRequest(request, config.imageDigest, config.limits),
    state: 'completed', response: badSignature
  };
  await assert.rejects(
    reconcileSandboxExecution(request, config, async () => new Response(JSON.stringify(status), { status: 200 })),
    /SANDBOX_ATTESTATION_SIGNATURE_INVALID/
  );
  await assert.rejects(
    reconcileSandboxExecution(request, config, async () => new Response(JSON.stringify({ ...status, digest: 'f'.repeat(64) }), { status: 200 })),
    /SANDBOX_RECONCILIATION_BINDING_MISMATCH/
  );
});
