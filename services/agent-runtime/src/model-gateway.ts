export type ChatRole = 'system' | 'user' | 'assistant';

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export interface ModelCompletionRequest {
  messages: ChatMessage[];
  maxOutputTokens?: number;
  temperature?: number;
}

export interface ModelCompletion {
  provider: string;
  model: string;
  content: string;
  finishReason: string | null;
  usage?: { inputTokens?: number; outputTokens?: number; totalTokens?: number };
}

export interface ModelProvider {
  readonly id: string;
  complete(request: Required<ModelCompletionRequest>): Promise<ModelCompletion>;
}

export class ModelGateway {
  constructor(private readonly provider: ModelProvider) {}

  async complete(request: ModelCompletionRequest): Promise<ModelCompletion> {
    if (!Array.isArray(request.messages) || request.messages.length < 1 || request.messages.length > 64) {
      throw new Error('MODEL_MESSAGES_MUST_BE_1_TO_64');
    }
    let totalCharacters = 0;
    for (const message of request.messages) {
      if (!message || !['system', 'user', 'assistant'].includes(message.role) ||
          typeof message.content !== 'string' || message.content.trim().length === 0 ||
          message.content.length > 40_000) {
        throw new Error('INVALID_MODEL_MESSAGE');
      }
      totalCharacters += message.content.length;
    }
    if (totalCharacters > 120_000) throw new Error('MODEL_CONTEXT_TOO_LARGE');

    const maxOutputTokens = request.maxOutputTokens ?? 2048;
    if (!Number.isInteger(maxOutputTokens) || maxOutputTokens < 1 || maxOutputTokens > 8192) {
      throw new Error('MODEL_OUTPUT_TOKEN_LIMIT_MUST_BE_1_TO_8192');
    }
    const temperature = request.temperature ?? 0.2;
    if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
      throw new Error('MODEL_TEMPERATURE_MUST_BE_0_TO_2');
    }

    return this.provider.complete({ messages: request.messages, maxOutputTokens, temperature });
  }
}

export interface OpenAICompatibleConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs?: number;
}

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export class OpenAICompatibleProvider implements ModelProvider {
  readonly id = 'openai-compatible';
  private readonly endpoint: string;
  private readonly timeoutMs: number;

  constructor(
    config: OpenAICompatibleConfig,
    private readonly transport: FetchLike = fetch,
  ) {
    if (!config.apiKey.trim() || !config.model.trim()) throw new Error('MODEL_PROVIDER_CREDENTIALS_REQUIRED');
    const url = new URL(config.baseUrl);
    const localHttp = url.protocol === 'http:' && ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
    if (url.protocol !== 'https:' && !localHttp) throw new Error('MODEL_PROVIDER_REQUIRES_HTTPS');
    if (url.username || url.password || url.search || url.hash) throw new Error('INVALID_MODEL_PROVIDER_URL');
    this.endpoint = url.toString().replace(/\/$/, '') + '/chat/completions';
    this.apiKey = config.apiKey;
    this.model = config.model;
    this.timeoutMs = config.timeoutMs ?? 30_000;
    if (!Number.isInteger(this.timeoutMs) || this.timeoutMs < 1000 || this.timeoutMs > 120_000) {
      throw new Error('MODEL_TIMEOUT_MUST_BE_1000_TO_120000_MS');
    }
  }

  private readonly apiKey: string;
  private readonly model: string;

  async complete(request: Required<ModelCompletionRequest>): Promise<ModelCompletion> {
    let response: Response;
    try {
      response = await this.transport(this.endpoint, {
        method: 'POST',
        redirect: 'error',
        headers: {
          Authorization: 'Bearer ' + this.apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: this.model,
          messages: request.messages,
          max_tokens: request.maxOutputTokens,
          temperature: request.temperature,
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new Error('MODEL_PROVIDER_REQUEST_FAILED');
    }

    if (!response.ok) throw new Error('MODEL_PROVIDER_HTTP_' + response.status);
    let payload: {
      model?: unknown;
      choices?: Array<{ finish_reason?: unknown; message?: { content?: unknown } }>;
      usage?: { prompt_tokens?: unknown; completion_tokens?: unknown; total_tokens?: unknown };
    };
    try {
      payload = await response.json() as typeof payload;
    } catch {
      throw new Error('MODEL_PROVIDER_INVALID_RESPONSE');
    }
    const content = payload.choices?.[0]?.message?.content;
    if (typeof content !== 'string') throw new Error('MODEL_PROVIDER_MISSING_TEXT_OUTPUT');
    if (content.length > 200_000) throw new Error('MODEL_PROVIDER_OUTPUT_TOO_LARGE');
    const usage = payload.usage;
    return {
      provider: this.id,
      model: typeof payload.model === 'string' ? payload.model : this.model,
      content,
      finishReason: typeof payload.choices?.[0]?.finish_reason === 'string' ? payload.choices[0].finish_reason : null,
      ...(usage ? { usage: {
        ...(typeof usage.prompt_tokens === 'number' ? { inputTokens: usage.prompt_tokens } : {}),
        ...(typeof usage.completion_tokens === 'number' ? { outputTokens: usage.completion_tokens } : {}),
        ...(typeof usage.total_tokens === 'number' ? { totalTokens: usage.total_tokens } : {}),
      } } : {}),
    };
  }
}

export function createConfiguredModelGateway(env: Record<string, string | undefined> = process.env): ModelGateway | null {
  if (env.AGENTHUB_MODEL_PROVIDER !== 'openai-compatible') return null;
  const baseUrl = env.AGENTHUB_MODEL_BASE_URL;
  const apiKey = env.AGENTHUB_MODEL_API_KEY;
  const model = env.AGENTHUB_MODEL_NAME;
  if (!baseUrl || !apiKey || !model) return null;
  const timeoutMs = env.AGENTHUB_MODEL_TIMEOUT_MS ? Number(env.AGENTHUB_MODEL_TIMEOUT_MS) : undefined;
  return new ModelGateway(new OpenAICompatibleProvider({
    baseUrl,
    apiKey,
    model,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  }));
}
