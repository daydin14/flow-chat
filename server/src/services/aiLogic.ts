/**
 * Pure Flow AI helpers — transcript building, @Flow detection, and robust
 * parsing of model output. No DB / network access, unit-tested directly.
 * Model output is never trusted to be well-formed JSON; every parser has a
 * plain-text fallback.
 */

export interface TranscriptMessage {
  senderName: string;
  type: string;
  body: string | null;
  sentAt: Date;
  deletedAt?: Date | null;
}

/** Hard caps so a huge thread can't blow up the prompt (or the free tier). */
export const MAX_CONTEXT_MESSAGES = 100;
export const MAX_CONTEXT_CHARS = 12_000;

function relativeTime(sentAt: Date, now: Date): string {
  const diffMs = now.getTime() - sentAt.getTime();
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return sentAt.toISOString().slice(0, 10);
}

function bodyForTranscript(message: TranscriptMessage): string | null {
  if (message.deletedAt) return null;
  switch (message.type) {
    case 'system':
      return null; // membership notices are noise for the model
    case 'image':
      return message.body ? `[photo] ${message.body}` : '[photo]';
    case 'voice':
      return '[voice message]';
    case 'gif':
      return '[GIF]';
    case 'file':
      return '[file]';
    default:
      return message.body?.trim() ? message.body.trim() : null;
  }
}

/**
 * Builds a compact "Name (2h ago): text" transcript, oldest → newest,
 * capped at MAX_CONTEXT_MESSAGES and MAX_CONTEXT_CHARS (oldest lines are
 * dropped first so the most recent context always survives).
 */
export function buildTranscript(
  messages: TranscriptMessage[],
  now: Date = new Date(),
  maxMessages: number = MAX_CONTEXT_MESSAGES,
  maxChars: number = MAX_CONTEXT_CHARS,
): string {
  const lines: string[] = [];
  for (const message of messages.slice(-maxMessages)) {
    const body = bodyForTranscript(message);
    if (body === null) continue;
    lines.push(`${message.senderName} (${relativeTime(message.sentAt, now)}): ${body}`);
  }
  let transcript = lines.join('\n');
  while (transcript.length > maxChars && lines.length > 1) {
    lines.shift();
    transcript = lines.join('\n');
  }
  return transcript.length > maxChars ? transcript.slice(-maxChars) : transcript;
}

/** Explicit @Flow mention token (word-boundary, case-insensitive). */
const FLOW_MENTION = /(^|\s)@flow(?=$|[\s.,!?;:])/i;

export function mentionsFlow(body: string | null | undefined): boolean {
  return Boolean(body && FLOW_MENTION.test(body));
}

/** The question part of an @Flow message, mention stripped. */
export function extractFlowQuestion(body: string): string {
  return body.replace(/(^|\s)@flow(?=$|[\s.,!?;:])/gi, ' ').replace(/\s+/g, ' ').trim();
}

/** Extracts the first JSON value (array or object) from model output,
 *  tolerating code fences and surrounding prose. Returns null on failure. */
function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates = [fenced?.[1], text].filter((c): c is string => Boolean(c));
  for (const candidate of candidates) {
    const start = candidate.search(/[[{]/);
    if (start === -1) continue;
    const open = candidate[start];
    const close = open === '[' ? ']' : '}';
    const end = candidate.lastIndexOf(close);
    if (end <= start) continue;
    try {
      return JSON.parse(candidate.slice(start, end + 1));
    } catch {
      // fall through to the next candidate / plain-text parsing
    }
  }
  return null;
}

const cleanLine = (line: string): string =>
  line
    .replace(/^[\s\-*•\d.)]+/, '')
    .replace(/^["'“]|["'”]$/g, '')
    .trim();

/** Parses 3 smart replies from a JSON array, falling back to line splitting. */
export function parseSmartReplies(text: string): string[] {
  const json = extractJson(text);
  if (Array.isArray(json)) {
    const replies = json
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(0, 3);
    if (replies.length > 0) return replies;
  }
  return text
    .split('\n')
    .map(cleanLine)
    .filter((line) => line.length > 0 && line.length <= 120)
    .slice(0, 3);
}

export interface ActionItem {
  text: string;
  owner: string | null;
}

/** Parses action items from a JSON array of {text, owner?}, with a
 *  bullet-list fallback. Returns [] when the model found none. */
export function parseActionItems(text: string): ActionItem[] {
  if (/^\s*(none|no action items|nothing)\b/i.test(text)) return [];
  const json = extractJson(text);
  if (Array.isArray(json)) {
    const items = json.flatMap((item): ActionItem[] => {
      if (typeof item === 'string' && item.trim()) return [{ text: item.trim(), owner: null }];
      if (item && typeof item === 'object') {
        const record = item as Record<string, unknown>;
        const itemText = typeof record.text === 'string' ? record.text.trim() : '';
        if (!itemText) return [];
        const owner =
          typeof record.owner === 'string' && record.owner.trim() ? record.owner.trim() : null;
        return [{ text: itemText, owner }];
      }
      return [];
    });
    if (items.length > 0 || json.length === 0) return items.slice(0, 20);
  }
  return text
    .split('\n')
    .map(cleanLine)
    .filter((line) => line.length > 0 && !/^none\b/i.test(line))
    .slice(0, 20)
    .map((line) => {
      const ownerMatch = line.match(/^([^:]{1,40}):\s+(.+)$/);
      return ownerMatch
        ? { text: ownerMatch[2].trim(), owner: ownerMatch[1].trim() }
        : { text: line, owner: null };
    });
}

export interface TranslationResult {
  translation: string;
  sourceLanguage: string | null;
}

/** Parses {translation, sourceLanguage} JSON, falling back to plain text. */
export function parseTranslation(text: string): TranslationResult {
  const json = extractJson(text);
  if (json && typeof json === 'object' && !Array.isArray(json)) {
    const record = json as Record<string, unknown>;
    if (typeof record.translation === 'string' && record.translation.trim()) {
      return {
        translation: record.translation.trim(),
        sourceLanguage:
          typeof record.sourceLanguage === 'string' && record.sourceLanguage.trim()
            ? record.sourceLanguage.trim()
            : null,
      };
    }
  }
  return { translation: text.trim(), sourceLanguage: null };
}
