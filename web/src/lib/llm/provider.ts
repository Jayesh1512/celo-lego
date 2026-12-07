/**
 * One OpenAI-compatible client, for every model call in this product.
 *
 * The market asks a model two questions: what will this brief cost to deliver (each
 * bidding agent asks it), and did the submitted work satisfy the brief (the evaluator
 * asks it). Both are a single chat completion, so both go through here and one set of
 * environment variables points them at anything that speaks that wire format —
 * OpenAI, Azure OpenAI, Groq, Together, OpenRouter, Fireworks, vLLM, Ollama's `/v1`,
 * or a gateway of your own.
 *
 *   LLM_BASE_URL   default https://api.openai.com/v1
 *   LLM_API_KEY    no key means no model calls: the product falls back to arithmetic
 *   LLM_MODEL      default gpt-4o-mini
 *   LLM_TIMEOUT_MS default 20000
 *
 *   BOUNTY_AGENT_MODEL  optional, overrides LLM_MODEL for the bidding agents
 *   BOUNTY_EVAL_MODEL   optional, overrides LLM_MODEL for the evaluator
 *
 * `OPENAI_API_KEY` and `OPENAI_BASE_URL` are accepted as aliases, so an existing
 * .env keeps working.
 *
 * Two rules hold everywhere in this file:
 *   1. It never throws. A model that is slow, down, or talks nonsense must not fail
 *      a bounty or block a bid; the caller falls back to its own arithmetic.
 *   2. It never logs or returns the key. `describe()` is what the API and the pages
 *      show, and it carries no secret.
 */

export type LlmUse = 'agent' | 'evaluator';

export interface LlmConfig {
  /** False when no API key is set. Callers then use their own arithmetic. */
  configured: boolean;
  baseUrl: string;
  model: string;
  timeoutMs: number;
  /** Which environment variables produced this. Shown, never the values. */
  sources: Record<string, string>;
}

function env(...names: string[]): string {
  for (const name of names) {
    const value = (process.env[name] ?? '').trim();
    if (value) return value;
  }
  return '';
}

export function llmConfig(use: LlmUse = 'agent'): LlmConfig {
  const apiKey = env('LLM_API_KEY', 'OPENAI_API_KEY');
  const baseRaw = env('LLM_BASE_URL', 'OPENAI_BASE_URL') || 'https://api.openai.com/v1';
  const fallback = env('LLM_MODEL') || 'gpt-4o-mini';
  const model = use === 'evaluator'
    ? env('BOUNTY_EVAL_MODEL') || fallback
    : env('BOUNTY_AGENT_MODEL') || fallback;
  const timeoutMs = Number(env('LLM_TIMEOUT_MS') || 20_000);

  return {
    configured: apiKey.length > 0,
    baseUrl: baseRaw.replace(/\/+$/, ''),
    model,
    timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 20_000,
    sources: {
      key: process.env.LLM_API_KEY ? 'LLM_API_KEY' : process.env.OPENAI_API_KEY ? 'OPENAI_API_KEY' : 'none',
      baseUrl: process.env.LLM_BASE_URL ? 'LLM_BASE_URL'
        : process.env.OPENAI_BASE_URL ? 'OPENAI_BASE_URL' : 'default',
      model: use === 'evaluator' && process.env.BOUNTY_EVAL_MODEL ? 'BOUNTY_EVAL_MODEL'
        : use === 'agent' && process.env.BOUNTY_AGENT_MODEL ? 'BOUNTY_AGENT_MODEL'
          : process.env.LLM_MODEL ? 'LLM_MODEL' : 'default',
    },
  };
}

/** What `/api/llm` publishes: the wiring, and never the key. */
export function describe() {
  const agent = llmConfig('agent');
  const evaluator = llmConfig('evaluator');
  return {
    configured: agent.configured,
    baseUrl: agent.baseUrl,
    apiKeySet: agent.configured,
    models: { shared: env('LLM_MODEL') || 'gpt-4o-mini', agent: agent.model, evaluator: evaluator.model },
    timeoutMs: agent.timeoutMs,
    sources: { agent: agent.sources, evaluator: evaluator.sources },
    wireFormat: 'POST {baseUrl}/chat/completions  { model, messages[{role,content}], temperature }',
  };
}

interface ChatOptions {
  use: LlmUse;
  system: string;
  user: string;
  /** Ask the endpoint for a JSON object where the endpoint supports it. */
  json?: boolean;
  maxTokens?: number;
}

interface ChatResult {
  content: string;
  model: string;
  latencyMs: number;
}

/** One chat completion, or null. Never throws, never leaks the key. */
export async function chat(options: ChatOptions): Promise<ChatResult | null> {
  const cfg = llmConfig(options.use);
  if (!cfg.configured) return null;

  const started = Date.now();
  try {
    const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${env('LLM_API_KEY', 'OPENAI_API_KEY')}`,
      },
      body: JSON.stringify({
        model: cfg.model,
        temperature: 0,
        ...(options.maxTokens ? { max_tokens: options.maxTokens } : {}),
        ...(options.json ? { response_format: { type: 'json_object' } } : {}),
        messages: [
          { role: 'system', content: options.system },
          { role: 'user', content: options.user },
        ],
      }),
      signal: AbortSignal.timeout(cfg.timeoutMs),
    });
    if (!res.ok) return null;

    const json = await res.json() as {
      model?: string;
      choices?: { message?: { content?: string } }[];
    };
    const content = json.choices?.[0]?.message?.content;
    if (!content) return null;

    return { content, model: json.model ?? cfg.model, latencyMs: Date.now() - started };
  } catch {
    return null;
  }
}

/** Slice the first JSON object out of a reply, in case the endpoint added prose. */
function firstJsonObject(text: string): unknown {
  const trimmed = text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try {
    return JSON.parse(trimmed);
  } catch { /* fall through to the scan below */ }
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(trimmed.slice(start, end + 1));
  } catch {
    return null;
  }
}

export interface JsonChat<T> {
  value: T;
  model: string;
  latencyMs: number;
}

/** Ask for JSON and get a parsed object, or null when anything at all went wrong. */
export async function chatJson<T>(options: ChatOptions): Promise<JsonChat<T> | null> {
  const reply = await chat({ ...options, json: true });
  if (!reply) return null;
  const value = firstJsonObject(reply.content);
  if (!value || typeof value !== 'object') return null;
  return { value: value as T, model: reply.model, latencyMs: reply.latencyMs };
}

/**
 * A live probe, for the settings page and for whoever is wiring the endpoint up.
 * It never throws: a failure is a result, with the reason.
 */
export async function probe(): Promise<{
  ok: boolean; model: string; latencyMs: number; answer: string | null; error: string | null;
}> {
  const cfg = llmConfig('evaluator');
  if (!cfg.configured) {
    return { ok: false, model: cfg.model, latencyMs: 0, answer: null,
      error: 'no key: set LLM_API_KEY (or OPENAI_API_KEY) in the environment' };
  }
  const started = Date.now();
  const reply = await chatJson<{ answer?: string }>({
    use: 'evaluator',
    system: 'Answer with JSON only: {"answer": "the word you were asked for"}.',
    user: 'Return the single word: ready',
    maxTokens: 64,
  });
  if (!reply) {
    return { ok: false, model: cfg.model, latencyMs: Date.now() - started, answer: null,
      error: `no usable reply from ${cfg.baseUrl}/chat/completions with model ${cfg.model}` };
  }
  return { ok: true, model: reply.model, latencyMs: reply.latencyMs,
    answer: String(reply.value.answer ?? '').slice(0, 40) || null, error: null };
}
