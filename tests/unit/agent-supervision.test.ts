import test from 'node:test';
import assert from 'node:assert/strict';
import { ModelGateway } from '../../services/agent-runtime/src/model-gateway.js';
import { superviseDiagnosticEvidence } from '../../services/worker/src/agent-supervision.js';

test('worker invokes a validated specialist plan and records dependency-aware model analysis', async () => {
  const calls: string[] = [];
  const gateway = new ModelGateway({
    id: 'test',
    async complete(request) {
      calls.push(request.messages[0]?.content ?? '');
      if (request.messages[0]?.content.includes('AgentHub Supervisor')) {
        return {
          provider: 'test-provider',
          model: 'test-model',
          content: JSON.stringify({
            version: 1,
            tasks: [
              { id: 'diagnose', agentId: 'debugging-specialist', objective: 'Analyse the diagnostic evidence.', dependsOn: [] },
              { id: 'verify', agentId: 'qa-verification', objective: 'Independently verify the analysis.', dependsOn: ['diagnose'] }
            ]
          }),
          finishReason: 'stop'
        };
      }
      return {
        provider: 'test-provider',
        model: 'test-model',
        content: 'Evidence-grounded finding. No execution performed.',
        finishReason: 'stop'
      };
    }
  });

  const result = await superviseDiagnosticEvidence({
    runId: '550e8400-e29b-41d4-a716-446655440000',
    sourceRevision: 'a'.repeat(40),
    evidence: [{
      adapter: 'typescript-parser',
      dimension: 'D2',
      check: 'typescript_javascript_syntax',
      outcome: 'passed',
      sha256: 'b'.repeat(64),
      limitations: ['Parser diagnostics only.']
    }],
    gateway
  });

  assert.equal(result.outputs.length, 2);
  assert.deepEqual(result.outputs.map((output) => output.agentId), ['debugging-specialist', 'qa-verification']);
  assert.equal(result.model.provider, 'test-provider');
  assert.equal(calls.length, 3);
  assert.match(calls[1] ?? '', /Debugging Specialist/);
  assert.match(calls[2] ?? '', /QA and Verification/);
});

test('worker supervision cannot dispatch arbitrary agent IDs or tools from model plans', async () => {
  const gateway = new ModelGateway({
    id: 'test',
    async complete() {
      return {
        provider: 'test-provider',
        model: 'test-model',
        content: JSON.stringify({
          version: 1,
          tasks: [{ id: 'run-shell', agentId: 'root-shell', objective: 'Execute untrusted repository code.', dependsOn: [] }]
        }),
        finishReason: 'stop'
      };
    }
  });
  await assert.rejects(() => superviseDiagnosticEvidence({
    runId: '550e8400-e29b-41d4-a716-446655440000',
    sourceRevision: 'a'.repeat(40),
    evidence: [],
    gateway
  }), /SUPERVISOR_AGENT_NOT_ALLOWED/);
});
