import test from 'node:test';
import assert from 'node:assert/strict';
import { ModelGateway, OpenAICompatibleProvider, createConfiguredModelGateway } from '../../services/agent-runtime/src/model-gateway';

const request = { messages: [{ role: 'user' as const, content: 'Explain this compiler error.' }] };

test('gateway rejects invalid context and unsafe generation bounds before provider invocation', async () => {
  let called = false;
  const gateway = new ModelGateway({ id: 'fake', complete: async () => { called = true; throw new Error('unexpected'); } });
  await assert.rejects(gateway.complete({ messages: [] }), /MODEL_MESSAGES_MUST_BE_1_TO_64/);
  await assert.rejects(gateway.complete({ messages: [{ role: 'user', content: ' ' }] }), /INVALID_MODEL_MESSAGE/);
  await assert.rejects(gateway.complete({ ...request, maxOutputTokens: 9000 }), /MODEL_OUTPUT_TOKEN_LIMIT/);
  await assert.rejects(gateway.complete({ ...request, temperature: 3 }), /MODEL_TEMPERATURE/);
  assert.equal(called, false);
});

test('OpenAI-compatible provider sends bounded requests and returns normalized text and usage', async () => {
  let sent: RequestInit | undefined;
  const provider = new OpenAICompatibleProvider({
    baseUrl: 'https://api.example.test/v1/',
    apiKey: 'secret-value',
    model: 'test-model',
  }, async (_url, init) => {
    sent = init;
    return new Response(JSON.stringify({
      model: 'test-model',
      choices: [{ finish_reason: 'stop', message: { content: 'Diagnosis complete.' } }],
      usage: { prompt_tokens: 20, completion_tokens: 7, total_tokens: 27 },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  const result = await provider.complete({ ...request, maxOutputTokens: 128, temperature: 0.1 });
  assert.equal(result.content, 'Diagnosis complete.');
  assert.equal(result.usage?.totalTokens, 27);
  assert.equal(result.provider, 'openai-compatible');
  assert.equal(sent?.method, 'POST');
  assert.equal((sent?.headers as Record<string, string>).Authorization, 'Bearer secret-value');
  assert.match(String(sent?.body), /"max_tokens":128/);
});

test('provider refuses insecure non-local endpoints and malformed URLs', () => {
  assert.throws(() => new OpenAICompatibleProvider({ baseUrl: 'http://model.example.test/v1', apiKey: 'x', model: 'm' }), /REQUIRES_HTTPS/);
  assert.throws(() => new OpenAICompatibleProvider({ baseUrl: 'https://user:pass@example.test/v1', apiKey: 'x', model: 'm' }), /INVALID_MODEL_PROVIDER_URL/);
});

test('provider errors do not expose response bodies or credentials', async () => {
  const provider = new OpenAICompatibleProvider({ baseUrl: 'https://api.example.test/v1', apiKey: 'secret-value', model: 'test-model' },
    async () => new Response('provider diagnostic contains secret-value', { status: 401 }));
  await assert.rejects(provider.complete({ ...request, maxOutputTokens: 64, temperature: 0.2 }), (error: unknown) => {
    assert.equal((error as Error).message, 'MODEL_PROVIDER_HTTP_401');
    assert.equal((error as Error).message.includes('secret-value'), false);
    return true;
  });
});

test('gateway is absent until provider, endpoint and credentials are configured', () => {
  assert.equal(createConfiguredModelGateway({}).then ? false : createConfiguredModelGateway({}), null);
  assert.ok(createConfiguredModelGateway({
    AGENTHUB_MODEL_PROVIDER: 'openai-compatible',
    AGENTHUB_MODEL_BASE_URL: 'https://api.example.test/v1',
    AGENTHUB_MODEL_API_KEY: 'secret',
    AGENTHUB_MODEL_NAME: 'model',
  }));
});
