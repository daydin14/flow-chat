import { aiConfigured, config } from '../config.js';

/**
 * AI provider abstraction for Flow (Phase 3).
 *
 * One implementation today — Google Gemini's free tier via plain fetch
 * against the REST API (no SDK dependency; the surface we need is a single
 * generateContent call). The key lives server-side only and is sent in the
 * `x-goog-api-key` header, never to the client.
 *
 * Graceful degradation, same pattern as Tenor/VAPID/Cloudinary: when
 * GEMINI_API_KEY is unset, `isAiConfigured()` is false, the client hides
 * Flow UI, and any direct call fails with AiNotConfiguredError instead of
 * crashing. Free-tier throttling (HTTP 429) maps to FlowRestingError so the
 * UI can show the friendly "Flow is resting" state from the spec.
 */

export class AiNotConfiguredError extends Error {
  constructor() {
    super('Flow AI is not configured on the server yet (GEMINI_API_KEY unset)');
    this.name = 'AiNotConfiguredError';
  }
}

/** Free-tier rate limit hit — Flow is resting, try again in a moment. */
export class FlowRestingError extends Error {
  constructor() {
    super('Flow is resting — the free AI tier is rate-limited right now. Try again in a moment.');
    this.name = 'FlowRestingError';
  }
}

export class AiUpstreamError extends Error {
  constructor(message = 'Flow could not reach the AI service right now') {
    super(message);
    this.name = 'AiUpstreamError';
  }
}

export function isAiConfigured(): boolean {
  return aiConfigured;
}

/** Current free-tier Flash model; override with GEMINI_MODEL. */
const DEFAULT_MODEL = 'gemini-2.5-flash';

export interface GenerateOptions {
  system?: string;
  maxOutputTokens?: number;
  temperature?: number;
}

interface GeminiResponse {
  candidates?: {
    content?: { parts?: { text?: string }[] };
    finishReason?: string;
  }[];
  promptFeedback?: { blockReason?: string };
}

/**
 * Generates text from a single prompt. Throws AiNotConfiguredError,
 * FlowRestingError (429), or AiUpstreamError (timeout / 5xx / blocked /
 * empty response) — callers map these to friendly responses.
 */
export async function generateText(prompt: string, opts: GenerateOptions = {}): Promise<string> {
  if (!aiConfigured) throw new AiNotConfiguredError();
  const model = config.GEMINI_MODEL?.trim() || DEFAULT_MODEL;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': config.GEMINI_API_KEY!,
      },
      body: JSON.stringify({
        ...(opts.system
          ? { systemInstruction: { parts: [{ text: opts.system }] } }
          : {}),
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          maxOutputTokens: opts.maxOutputTokens ?? 1024,
          temperature: opts.temperature ?? 0.7,
        },
      }),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    // Timeout (AbortError/TimeoutError) or network failure.
    throw new AiUpstreamError(
      err instanceof Error && err.name === 'TimeoutError'
        ? 'Flow took too long to respond — try again.'
        : 'Flow could not reach the AI service right now',
    );
  }

  if (res.status === 429) throw new FlowRestingError();
  if (!res.ok) {
    // Don't leak upstream bodies (may echo request details) to clients.
    throw new AiUpstreamError(`Flow's AI service returned an error (${res.status})`);
  }

  const data = (await res.json().catch(() => null)) as GeminiResponse | null;
  const text = data?.candidates?.[0]?.content?.parts
    ?.map((part) => part.text ?? '')
    .join('')
    .trim();
  if (!text) {
    throw new AiUpstreamError(
      data?.promptFeedback?.blockReason
        ? 'Flow could not answer that one.'
        : 'Flow returned an empty response — try again.',
    );
  }
  return text;
}
