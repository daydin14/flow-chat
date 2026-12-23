import { Types } from 'mongoose';
import { Conversation } from '../models/Conversation.js';
import { Message } from '../models/Message.js';
import { User } from '../models/User.js';
import type { MessageDTO } from '../types.js';
import { AiNotConfiguredError, generateText, isAiConfigured } from './ai.js';
import {
  buildTranscript,
  MAX_CONTEXT_MESSAGES,
  parseActionItems,
  parseSmartReplies,
  parseTranslation,
  type ActionItem,
  type TranscriptMessage,
  type TranslationResult,
} from './aiLogic.js';
import { HttpError, requireParticipant } from './chatService.js';
import { messagePreview } from './logic.js';
import { toMessageDTO } from './serializers.js';

/**
 * Flow, the AI assistant inside the chats (Phase 3).
 *
 * Privacy rule (from the spec): message content is sent to the AI only on
 * explicit user action — a Flow button press or an @Flow mention. Nothing
 * here runs automatically on message send except the @Flow handler, which
 * is itself the explicit mention.
 */

export const FLOW_FIREBASE_UID = 'flow-assistant';
export const FLOW_DISPLAY_NAME = 'Flow';

let flowUserIdCache: string | null = null;

/** The special Flow system user — author of type:'flow' messages. Created
 *  lazily on first use; never a conversation participant, never sign-in-able
 *  (no Firebase account exists for its uid). */
export async function getFlowUserId(): Promise<string> {
  if (flowUserIdCache) return flowUserIdCache;
  const user = await User.findOneAndUpdate(
    { firebaseUid: FLOW_FIREBASE_UID },
    {
      $setOnInsert: {
        firebaseUid: FLOW_FIREBASE_UID,
        displayName: FLOW_DISPLAY_NAME,
        email: 'flow@daves-flow-chat.local',
        avatarUrl: null,
        about: 'AI assistant inside your chats',
        lastSeenAt: new Date(),
      },
    },
    { upsert: true, new: true },
  ).lean();
  flowUserIdCache = String(user._id);
  return flowUserIdCache;
}

/** Test hook: the cached id is per-database; integration suites use a fresh
 *  in-memory Mongo per file, so they reset this between suites. */
export function resetFlowUserCache(): void {
  flowUserIdCache = null;
}

const oid = (v: string) => new Types.ObjectId(v);

/** Saves a Flow reply message and bumps the conversation preview. */
export async function saveFlowMessage(
  conversationId: string,
  body: string,
): Promise<MessageDTO> {
  const flowUserId = await getFlowUserId();
  const now = new Date();
  const doc = await Message.create({
    conversationId: oid(conversationId),
    senderId: oid(flowUserId),
    type: 'flow',
    body: body.slice(0, 4000),
    mediaUrl: null,
    mediaMeta: null,
    replyToId: null,
    reactions: [],
    readBy: [],
    deliveredTo: [],
    sentAt: now,
  });
  await Conversation.updateOne(
    { _id: oid(conversationId) },
    {
      $set: {
        lastMessage: {
          messageId: doc._id,
          senderId: oid(flowUserId),
          preview: messagePreview('flow', body),
          sentAt: now,
        },
        updatedAt: now,
      },
    },
  );
  return toMessageDTO(doc.toObject());
}

interface ContextResult {
  transcript: string;
  messageCount: number;
  participantNames: string[];
}

/**
 * Loads recent conversation context for a prompt. Participant-checked.
 * `mode` picks unread-only (for catch-up summaries) vs recent history.
 */
async function loadContext(
  conversationId: string,
  userId: string,
  opts: { limit?: number; sinceMessageId?: string; unreadOnly?: boolean } = {},
): Promise<ContextResult> {
  const conversation = await requireParticipant(conversationId, userId);
  const limit = Math.min(opts.limit ?? MAX_CONTEXT_MESSAGES, MAX_CONTEXT_MESSAGES);

  const filter: Record<string, unknown> = {
    conversationId: oid(conversationId),
    deletedAt: null,
    type: { $ne: 'system' },
  };
  if (opts.sinceMessageId) {
    if (!Types.ObjectId.isValid(opts.sinceMessageId)) {
      throw new HttpError(400, 'Invalid sinceMessageId');
    }
    const since = await Message.findById(opts.sinceMessageId).select('sentAt').lean();
    if (!since) throw new HttpError(404, 'Message not found');
    filter.sentAt = { $gt: since.sentAt };
  } else if (opts.unreadOnly) {
    filter.senderId = { $ne: oid(userId) };
    filter['readBy.userId'] = { $ne: oid(userId) };
  }

  const docs = await Message.find(filter).sort({ sentAt: -1 }).limit(limit).lean();
  const ordered = docs.reverse();

  const flowUserId = await getFlowUserId().catch(() => null);
  const senderIds = [...new Set(ordered.map((m) => String(m.senderId)))];
  const users = await User.find({ _id: { $in: senderIds } })
    .select('displayName')
    .lean();
  const nameById = new Map(users.map((u) => [String(u._id), u.displayName]));
  if (flowUserId) nameById.set(flowUserId, FLOW_DISPLAY_NAME);

  const participants = await User.find({ _id: { $in: conversation.participantIds } })
    .select('displayName')
    .lean();

  const transcriptMessages: TranscriptMessage[] = ordered.map((m) => ({
    senderName:
      String(m.senderId) === userId
        ? 'You'
        : (nameById.get(String(m.senderId)) ?? 'Someone'),
    type: m.type,
    body: m.body ?? null,
    sentAt: m.sentAt,
    deletedAt: m.deletedAt ?? null,
  }));

  return {
    transcript: buildTranscript(transcriptMessages),
    messageCount: ordered.length,
    participantNames: participants.map((p) => p.displayName),
  };
}

const FLOW_SYSTEM =
  'You are Flow, a friendly AI assistant inside a group/direct chat app called ' +
  "Dave's Flow Chat. Be concise and helpful. Never invent messages that are not " +
  'in the transcript. Refer to people by the names shown.';

function requireConfigured(): void {
  // generateText also checks; this gives endpoints a clean early failure
  // before any DB context loading.
  if (!isAiConfigured()) throw new AiNotConfiguredError();
}

/* ------------------------------ features ------------------------------ */

export async function summarizeConversation(
  conversationId: string,
  userId: string,
  opts: { sinceMessageId?: string; limit?: number } = {},
): Promise<{ summary: string; messageCount: number }> {
  requireConfigured();
  // Catch-up semantics: explicit cursor wins; otherwise unread messages if
  // there are any, else recent history.
  let context = await loadContext(conversationId, userId, {
    sinceMessageId: opts.sinceMessageId,
    unreadOnly: !opts.sinceMessageId,
    limit: opts.limit,
  });
  if (!opts.sinceMessageId && context.messageCount === 0) {
    context = await loadContext(conversationId, userId, { limit: opts.limit ?? 50 });
  }
  if (context.messageCount === 0 || !context.transcript) {
    return { summary: 'Nothing to summarize yet — no messages in this conversation.', messageCount: 0 };
  }
  const summary = await generateText(
    `Summarize this chat conversation for someone catching up. ` +
      `Use a one-line overview, then up to 5 short bullet points (•) for key topics, ` +
      `decisions, and plans. Keep it under 150 words. No markdown headings.\n\n` +
      `Transcript:\n${context.transcript}`,
    { system: FLOW_SYSTEM, maxOutputTokens: 512, temperature: 0.4 },
  );
  return { summary, messageCount: context.messageCount };
}

export async function smartReplies(
  conversationId: string,
  userId: string,
): Promise<{ replies: string[] }> {
  requireConfigured();
  const context = await loadContext(conversationId, userId, { limit: 20 });
  if (!context.transcript) return { replies: [] };
  const text = await generateText(
    `Here is a chat transcript. The user ("You") wants to reply to the latest message. ` +
      `Suggest exactly 3 short replies they could send: each under 12 words, varied in tone ` +
      `(e.g. agreeable, playful, practical), natural for texting. ` +
      `Respond with ONLY a JSON array of 3 strings, no other text.\n\n` +
      `Transcript:\n${context.transcript}`,
    { system: FLOW_SYSTEM, maxOutputTokens: 256, temperature: 0.8 },
  );
  return { replies: parseSmartReplies(text) };
}

export async function translateMessage(
  messageId: string,
  userId: string,
  targetLanguage = 'English',
): Promise<TranslationResult> {
  requireConfigured();
  if (!Types.ObjectId.isValid(messageId)) throw new HttpError(404, 'Message not found');
  const message = await Message.findById(messageId).lean();
  if (!message || message.deletedAt) throw new HttpError(404, 'Message not found');
  await requireParticipant(String(message.conversationId), userId);
  if (!message.body?.trim()) throw new HttpError(400, 'Only text messages can be translated');
  const text = await generateText(
    `Translate the following chat message into ${targetLanguage}. Detect its source language. ` +
      `Keep the tone casual and preserve emoji. Respond with ONLY a JSON object: ` +
      `{"translation": "...", "sourceLanguage": "..."}\n\nMessage: ${message.body}`,
    { system: FLOW_SYSTEM, maxOutputTokens: 512, temperature: 0.2 },
  );
  return parseTranslation(text);
}

export async function extractActionItems(
  conversationId: string,
  userId: string,
): Promise<{ items: ActionItem[]; messageCount: number }> {
  requireConfigured();
  const context = await loadContext(conversationId, userId, {});
  if (!context.transcript) return { items: [], messageCount: 0 };
  const text = await generateText(
    `Extract action items, plans, and to-dos from this chat transcript. ` +
      `Respond with ONLY a JSON array of objects {"text": "...", "owner": "Name or null"}. ` +
      `Owner is who committed to it, if clear. If there are none, respond with [].\n\n` +
      `Transcript:\n${context.transcript}`,
    { system: FLOW_SYSTEM, maxOutputTokens: 512, temperature: 0.3 },
  );
  return { items: parseActionItems(text), messageCount: context.messageCount };
}

export async function askFlow(
  conversationId: string,
  userId: string,
  question: string,
): Promise<{ answer: string }> {
  requireConfigured();
  const context = await loadContext(conversationId, userId, { limit: 50 });
  const me = await User.findById(userId).select('displayName').lean();
  const answer = await generateText(
    `${me?.displayName ?? 'A user'} asks: ${question}\n\n` +
      `Answer helpfully and briefly (under 200 words). Use the recent conversation ` +
      `below as context when relevant; if the answer is not in it, say so and ` +
      `answer generally if you can.\n\nRecent conversation:\n${context.transcript || '(no messages yet)'}`,
    { system: FLOW_SYSTEM, maxOutputTokens: 768, temperature: 0.6 },
  );
  return { answer };
}
