import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import { Types } from 'mongoose';
import { z } from 'zod';
import { config } from '../config.js';
import { verifyIdToken } from '../lib/firebaseAdmin.js';
import { Conversation } from '../models/Conversation.js';
import { Message } from '../models/Message.js';
import { User } from '../models/User.js';
import {
  HttpError,
  getConversationDTO,
  markConversationRead,
  requireParticipant,
  saveMessage,
  setMessagePinned,
  setMessageStarred,
} from '../services/chatService.js';
import { messagePreview } from '../services/logic.js';
import { sendPushToUsers } from '../services/push.js';
import {
  AiNotConfiguredError,
  FlowRestingError,
  isAiConfigured,
} from '../services/ai.js';
import { extractFlowQuestion, mentionsFlow } from '../services/aiLogic.js';
import { askFlow, getFlowUserId, saveFlowMessage } from '../services/flow.js';
import { toggleReaction } from '../services/logic.js';
import { toMessageDTO } from '../services/serializers.js';
import { addSocket, isOnline, onlineAmong, removeSocket } from './presence.js';

interface SocketData {
  userId: string;
}

type Ack<T> = (response: { ok: true; data: T } | { ok: false; error: string }) => void;

const sendSchema = z.object({
  conversationId: z.string().min(1),
  clientTempId: z.string().min(1).max(64),
  type: z.enum(['text', 'image', 'voice', 'gif', 'file']),
  body: z.string().trim().max(4000).optional(),
  mediaUrl: z.string().url().optional(),
  mediaMeta: z
    .object({
      width: z.number().positive().optional(),
      height: z.number().positive().optional(),
      durationSec: z.number().positive().optional(),
      sizeBytes: z.number().positive().max(25 * 1024 * 1024).optional(),
      mimeType: z.string().max(100).optional(),
      peaks: z.array(z.number().min(0).max(1)).max(64).optional(),
    })
    .optional(),
  replyToId: z.string().min(1).optional(),
});

const typingSchema = z.object({ conversationId: z.string().min(1) });
const readSchema = z.object({
  conversationId: z.string().min(1),
  messageId: z.string().min(1),
});
const reactSchema = z.object({
  messageId: z.string().min(1),
  emoji: z.string().min(1).max(16),
});
const editSchema = z.object({
  messageId: z.string().min(1),
  body: z.string().trim().min(1).max(4000),
});
const deleteSchema = z.object({ messageId: z.string().min(1) });
const pinSchema = z.object({ messageId: z.string().min(1), pinned: z.boolean() });
const starSchema = z.object({ messageId: z.string().min(1), starred: z.boolean() });

async function coParticipantIds(userId: string): Promise<string[]> {
  const conversations = await Conversation.find({ participantIds: userId })
    .select('participantIds')
    .lean();
  const ids = new Set<string>();
  for (const c of conversations) {
    for (const p of c.participantIds) {
      const id = String(p);
      if (id !== userId) ids.add(id);
    }
  }
  return [...ids];
}

/**
 * @Flow mention handling (Phase 3). Runs async after the sender's ack so a
 * slow AI call never blocks sending. The mention itself is the explicit
 * user action that authorizes sending context to the AI. Rate-limited or
 * unconfigured Flow still replies — with the friendly resting/setup note —
 * instead of leaving the mention hanging.
 */
async function handleFlowMention(
  io: Server,
  conversationId: string,
  participantIds: string[],
  askerId: string,
  body: string,
): Promise<void> {
  io.to(`conv:${conversationId}`).emit('flow:thinking', { conversationId, thinking: true });
  try {
    let reply: string;
    if (!isAiConfigured()) {
      reply =
        "Hi, I'm Flow ✨ — I'm not set up on this server yet. " +
        'Once a Gemini API key is added, @mention me and I can help summarize, translate, and answer questions.';
    } else {
      const question = extractFlowQuestion(body) || 'Say hello and briefly explain what you can do.';
      try {
        reply = (await askFlow(conversationId, askerId, question)).answer;
      } catch (err) {
        if (err instanceof FlowRestingError) {
          reply = "I'm resting right now 😴 — the free AI tier is rate-limited. Ask me again in a moment.";
        } else if (err instanceof AiNotConfiguredError) {
          reply = "I'm not set up on this server yet — a Gemini API key needs to be added.";
        } else {
          reply = "Sorry, I hit a snag answering that. Try asking me again.";
        }
      }
    }
    const flowMessage = await saveFlowMessage(conversationId, reply);
    io.to(`conv:${conversationId}`).emit('message:new', flowMessage);
    await Promise.all(
      participantIds.map(async (pid) => {
        io.to(`user:${pid}`).emit(
          'conversation:updated',
          await getConversationDTO(conversationId, pid),
        );
      }),
    );
  } catch {
    // Flow must never take down message sending; failures are silent here
    // because the resting/setup replies above cover the expected cases.
  } finally {
    io.to(`conv:${conversationId}`).emit('flow:thinking', { conversationId, thinking: false });
  }
}

export function createSocketServer(httpServer: HttpServer): Server {
  const io = new Server(httpServer, {
    cors: { origin: config.CLIENT_ORIGIN, credentials: true },
  });

  // Handshake auth: same Firebase ID token as REST, verified server-side.
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (typeof token !== 'string' || !token) return next(new Error('Missing auth token'));
      const identity = await verifyIdToken(token);
      if (!identity) return next(new Error('Auth is not configured on the server yet'));
      const user = await User.findOne({ firebaseUid: identity.firebaseUid }).select('_id').lean();
      if (!user) return next(new Error('Profile not synced yet'));
      (socket.data as SocketData).userId = String(user._id);
      next();
    } catch {
      next(new Error('Invalid or expired token'));
    }
  });

  io.on('connection', (socket: Socket) => {
    const userId = (socket.data as SocketData).userId;
    socket.join(`user:${userId}`);

    // Register handlers synchronously, before any await: a client that emits
    // immediately on connect must not have its first events dropped while
    // room joins / presence lookups are still in flight.
    const fail = (ack: Ack<never> | undefined, err: unknown) => {
      const message = err instanceof HttpError ? err.message : 'Something went wrong';
      if (typeof ack === 'function') ack({ ok: false, error: message });
    };

    socket.on('message:send', async (payload: unknown, ack?: Ack<unknown>) => {
      try {
        const input = sendSchema.parse(payload);
        if (input.type === 'text' && !input.body) throw new HttpError(400, 'Message body is empty');
        if (input.type !== 'text' && !input.mediaUrl) {
          throw new HttpError(400, 'Media message needs a mediaUrl');
        }
        const conversation = await requireParticipant(input.conversationId, userId);
        const participantIds = conversation.participantIds.map(String);
        const message = await saveMessage(userId, input, onlineAmong(participantIds));

        socket.join(`conv:${input.conversationId}`);
        io.to(`conv:${input.conversationId}`).emit('message:new', message);
        // Refresh conversation lists (last message + unread) for everyone.
        await Promise.all(
          participantIds.map(async (pid) => {
            io.to(`user:${pid}`).emit(
              'conversation:updated',
              await getConversationDTO(input.conversationId, pid),
            );
          }),
        );
        if (typeof ack === 'function') {
          ack({ ok: true, data: { clientTempId: input.clientTempId, message } });
        }
        // @Flow mention: explicit user action, handled async so the ack
        // above is never blocked by an AI call. Flow never triggers itself
        // (its messages are type 'flow', saved directly, not via this path).
        if (input.type === 'text' && mentionsFlow(input.body)) {
          void getFlowUserId()
            .then((flowId) => {
              if (userId !== flowId) {
                return handleFlowMention(
                  io,
                  input.conversationId,
                  participantIds,
                  userId,
                  input.body!,
                );
              }
            })
            .catch(() => undefined);
        }
        // Web Push to participants who are not currently online.
        // No-op when VAPID env vars are unset.
        const offlineIds = participantIds.filter((pid) => pid !== userId && !isOnline(pid));
        if (offlineIds.length > 0) {
          const sender = await User.findById(userId).select('displayName').lean();
          const title =
            conversation.type === 'group' && conversation.name
              ? `${sender?.displayName ?? 'Someone'} in ${conversation.name}`
              : (sender?.displayName ?? "Dave's Flow Chat");
          void sendPushToUsers(offlineIds, {
            title,
            body: messagePreview(input.type, input.body),
            conversationId: input.conversationId,
            url: '/flow-chat/',
          }).catch(() => undefined);
        }
      } catch (err) {
        fail(ack as Ack<never>, err);
      }
    });

    const typing = (isTyping: boolean) => async (payload: unknown) => {
      try {
        const { conversationId } = typingSchema.parse(payload);
        await requireParticipant(conversationId, userId);
        socket.to(`conv:${conversationId}`).emit('typing', {
          conversationId,
          userId,
          isTyping,
        });
      } catch {
        // Typing is best-effort; never surface errors for it.
      }
    };
    socket.on('typing:start', typing(true));
    socket.on('typing:stop', typing(false));

    socket.on('message:read', async (payload: unknown, ack?: Ack<unknown>) => {
      try {
        const { conversationId, messageId } = readSchema.parse(payload);
        const updated = await markConversationRead(conversationId, userId, messageId);
        for (const message of updated) {
          io.to(`conv:${conversationId}`).emit('message:updated', message);
        }
        io.to(`user:${userId}`).emit(
          'conversation:updated',
          await getConversationDTO(conversationId, userId),
        );
        if (typeof ack === 'function') ack({ ok: true, data: { updated: updated.length } });
      } catch (err) {
        fail(ack as Ack<never>, err);
      }
    });

    socket.on('message:react', async (payload: unknown, ack?: Ack<unknown>) => {
      try {
        const { messageId, emoji } = reactSchema.parse(payload);
        if (!Types.ObjectId.isValid(messageId)) throw new HttpError(404, 'Message not found');
        const message = await Message.findById(messageId);
        if (!message) throw new HttpError(404, 'Message not found');
        await requireParticipant(String(message.conversationId), userId);
        message.reactions = toggleReaction(
          message.reactions.map((r) => ({ userId: String(r.userId), emoji: r.emoji })),
          userId,
          emoji,
        ) as unknown as typeof message.reactions;
        await message.save();
        const dto = toMessageDTO(message.toObject());
        io.to(`conv:${String(message.conversationId)}`).emit('message:updated', dto);
        if (typeof ack === 'function') ack({ ok: true, data: dto });
      } catch (err) {
        fail(ack as Ack<never>, err);
      }
    });

    socket.on('message:edit', async (payload: unknown, ack?: Ack<unknown>) => {
      try {
        const { messageId, body } = editSchema.parse(payload);
        if (!Types.ObjectId.isValid(messageId)) throw new HttpError(404, 'Message not found');
        const message = await Message.findById(messageId);
        if (!message) throw new HttpError(404, 'Message not found');
        await requireParticipant(String(message.conversationId), userId);
        if (String(message.senderId) !== userId) {
          throw new HttpError(403, 'You can only edit your own messages');
        }
        if (message.deletedAt) throw new HttpError(400, 'Message was deleted');
        message.body = body;
        message.editedAt = new Date();
        await message.save();
        const dto = toMessageDTO(message.toObject());
        io.to(`conv:${String(message.conversationId)}`).emit('message:updated', dto);
        if (typeof ack === 'function') ack({ ok: true, data: dto });
      } catch (err) {
        fail(ack as Ack<never>, err);
      }
    });

    socket.on('message:delete', async (payload: unknown, ack?: Ack<unknown>) => {
      try {
        const { messageId } = deleteSchema.parse(payload);
        if (!Types.ObjectId.isValid(messageId)) throw new HttpError(404, 'Message not found');
        const message = await Message.findById(messageId);
        if (!message) throw new HttpError(404, 'Message not found');
        await requireParticipant(String(message.conversationId), userId);
        if (String(message.senderId) !== userId) {
          throw new HttpError(403, 'You can only delete your own messages');
        }
        message.deletedAt = new Date();
        message.pinnedAt = null;
        message.pinnedBy = null;
        message.body = null;
        message.mediaUrl = null;
        await message.save();
        const dto = toMessageDTO(message.toObject());
        io.to(`conv:${String(message.conversationId)}`).emit('message:updated', dto);
        if (typeof ack === 'function') ack({ ok: true, data: dto });
      } catch (err) {
        fail(ack as Ack<never>, err);
      }
    });

    socket.on('message:pin', async (payload: unknown, ack?: Ack<unknown>) => {
      try {
        const { messageId, pinned } = pinSchema.parse(payload);
        const dto = await setMessagePinned(messageId, userId, pinned);
        io.to(`conv:${dto.conversationId}`).emit('message:updated', dto);
        if (typeof ack === 'function') ack({ ok: true, data: dto });
      } catch (err) {
        fail(ack as Ack<never>, err);
      }
    });

    socket.on('message:star', async (payload: unknown, ack?: Ack<unknown>) => {
      try {
        const { messageId, starred } = starSchema.parse(payload);
        const dto = await setMessageStarred(messageId, userId, starred);
        // Stars are private: only the acting user's own sockets get this.
        io.to(`user:${userId}`).emit('message:updated', dto);
        if (typeof ack === 'function') ack({ ok: true, data: dto });
      } catch (err) {
        fail(ack as Ack<never>, err);
      }
    });

    socket.on('disconnect', async () => {
      const wentOffline = removeSocket(userId, socket.id);
      if (!wentOffline || isOnline(userId)) return;
      const lastSeenAt = new Date();
      try {
        await User.updateOne({ _id: userId }, { $set: { lastSeenAt } });
      } catch {
        // Presence is best-effort; a DB hiccup here must not crash the server.
      }
      const peersNow = await coParticipantIds(userId).catch(() => [] as string[]);
      for (const peerId of peersNow) {
        io.to(`user:${peerId}`).emit('presence', {
          userId,
          online: false,
          lastSeenAt: lastSeenAt.toISOString(),
        });
      }
    });

    // Async init after handlers are live: join conversation rooms, presence.
    void (async () => {
      const conversations = await Conversation.find({ participantIds: userId })
        .select('_id')
        .lean();
      for (const c of conversations) socket.join(`conv:${String(c._id)}`);

      const cameOnline = addSocket(userId, socket.id);
      const peers = await coParticipantIds(userId);
      // Snapshot of who is online right now, for this socket only.
      socket.emit('presence:snapshot', {
        onlineUserIds: onlineAmong(peers),
      });
      if (cameOnline) {
        for (const peerId of peers) {
          io.to(`user:${peerId}`).emit('presence', { userId, online: true, lastSeenAt: null });
        }
      }
    })().catch(() => undefined);
  });

  return io;
}
