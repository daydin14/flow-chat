import { Types } from 'mongoose';
import { Conversation } from '../models/Conversation.js';
import { Message } from '../models/Message.js';
import { User } from '../models/User.js';
import { directConversationKey, messagePreview } from './logic.js';
import { toConversationDTO, toMessageDTO } from './serializers.js';
import type { ConversationDTO, MessageDTO, MessageType, MediaMeta } from '../types.js';

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

const oid = (v: string) => new Types.ObjectId(v);

async function participantsOf(participantIds: unknown[]) {
  return User.find({ _id: { $in: participantIds } }).lean();
}

export async function unreadCountFor(conversationId: string, userId: string): Promise<number> {
  return Message.countDocuments({
    conversationId: oid(conversationId),
    senderId: { $ne: oid(userId) },
    'readBy.userId': { $ne: oid(userId) },
  });
}

export async function listConversations(userId: string): Promise<ConversationDTO[]> {
  const conversations = await Conversation.find({ participantIds: oid(userId) })
    .sort({ updatedAt: -1 })
    .lean();
  return Promise.all(
    conversations.map(async (c) =>
      toConversationDTO(
        c,
        await participantsOf(c.participantIds),
        await unreadCountFor(String(c._id), userId),
      ),
    ),
  );
}

export async function getConversationDTO(
  conversationId: string,
  userId: string,
): Promise<ConversationDTO> {
  const conversation = await Conversation.findById(conversationId).lean();
  if (!conversation) throw new HttpError(404, 'Conversation not found');
  return toConversationDTO(
    conversation,
    await participantsOf(conversation.participantIds),
    await unreadCountFor(conversationId, userId),
  );
}

/** Idempotent: returns the existing direct conversation for the pair if one
 *  exists, otherwise creates it. The unique directKey index makes this safe
 *  under concurrent requests. */
export async function findOrCreateDirect(userId: string, otherUserId: string) {
  if (userId === otherUserId) throw new HttpError(400, 'Cannot start a chat with yourself');
  const other = await User.findById(otherUserId).lean();
  if (!other) throw new HttpError(404, 'User not found');

  const directKey = directConversationKey(userId, otherUserId);
  const existing = await Conversation.findOne({ directKey }).lean();
  if (existing) return existing;

  try {
    const created = await Conversation.create({
      type: 'direct',
      participantIds: [oid(userId), oid(otherUserId)],
      createdBy: oid(userId),
      directKey,
    });
    return created.toObject();
  } catch (err: unknown) {
    // Lost a race with a concurrent create — return the winner.
    if (typeof err === 'object' && err !== null && 'code' in err && err.code === 11000) {
      const winner = await Conversation.findOne({ directKey }).lean();
      if (winner) return winner;
    }
    throw err;
  }
}

export async function createGroup(userId: string, name: string, participantIds: string[]) {
  const unique = [...new Set([userId, ...participantIds])];
  if (unique.length < 2) throw new HttpError(400, 'A group needs at least one other member');
  const found = await User.countDocuments({ _id: { $in: unique.map(oid) } });
  if (found !== unique.length) throw new HttpError(404, 'One or more users not found');

  const created = await Conversation.create({
    type: 'group',
    name,
    participantIds: unique.map(oid),
    createdBy: oid(userId),
    // directKey intentionally omitted so the sparse unique index ignores it.
  });
  return created.toObject();
}

/** Loads a conversation and asserts the user participates in it. */
export async function requireParticipant(conversationId: string, userId: string) {
  if (!Types.ObjectId.isValid(conversationId)) throw new HttpError(404, 'Conversation not found');
  const conversation = await Conversation.findById(conversationId).lean();
  if (!conversation) throw new HttpError(404, 'Conversation not found');
  const isParticipant = conversation.participantIds.some((p) => String(p) === userId);
  if (!isParticipant) throw new HttpError(403, 'You are not a participant in this conversation');
  return conversation;
}

export async function listMessages(
  conversationId: string,
  userId: string,
  cursor: string | undefined,
  limit: number,
): Promise<{ messages: MessageDTO[]; nextCursor: string | null }> {
  await requireParticipant(conversationId, userId);
  const filter: Record<string, unknown> = { conversationId: oid(conversationId) };
  if (cursor) {
    const cursorDate = new Date(cursor);
    if (Number.isNaN(cursorDate.getTime())) throw new HttpError(400, 'Invalid cursor');
    filter.sentAt = { $lt: cursorDate };
  }
  const docs = await Message.find(filter).sort({ sentAt: -1 }).limit(limit + 1).lean();
  const hasMore = docs.length > limit;
  const page = hasMore ? docs.slice(0, limit) : docs;
  return {
    messages: page.map(toMessageDTO).reverse(), // oldest → newest for display
    nextCursor: hasMore ? page[page.length - 1].sentAt.toISOString() : null,
  };
}

export interface SendMessageInput {
  conversationId: string;
  type: MessageType;
  body?: string;
  mediaUrl?: string;
  mediaMeta?: MediaMeta;
  replyToId?: string;
}

export async function saveMessage(
  senderId: string,
  input: SendMessageInput,
  deliveredToUserIds: string[],
): Promise<MessageDTO> {
  const conversation = await requireParticipant(input.conversationId, senderId);
  const now = new Date();
  const doc = await Message.create({
    conversationId: oid(input.conversationId),
    senderId: oid(senderId),
    type: input.type,
    body: input.body ?? null,
    mediaUrl: input.mediaUrl ?? null,
    mediaMeta: input.mediaMeta ?? null,
    replyToId: input.replyToId ? oid(input.replyToId) : null,
    reactions: [],
    readBy: [],
    deliveredTo: deliveredToUserIds
      .filter((id) => id !== senderId)
      .map((id) => ({ userId: oid(id), deliveredAt: now })),
    sentAt: now,
  });

  await Conversation.updateOne(
    { _id: conversation._id },
    {
      $set: {
        lastMessage: {
          messageId: doc._id,
          senderId: oid(senderId),
          preview: messagePreview(input.type, input.body),
          sentAt: now,
        },
        updatedAt: now,
      },
    },
  );

  return toMessageDTO(doc.toObject());
}

/** Marks every message in the conversation up to `upToMessageId` (inclusive)
 *  as read by this user. Returns the updated messages for broadcast. */
export async function markConversationRead(
  conversationId: string,
  userId: string,
  upToMessageId?: string,
): Promise<MessageDTO[]> {
  await requireParticipant(conversationId, userId);
  const filter: Record<string, unknown> = {
    conversationId: oid(conversationId),
    senderId: { $ne: oid(userId) },
    'readBy.userId': { $ne: oid(userId) },
  };
  if (upToMessageId) {
    if (!Types.ObjectId.isValid(upToMessageId)) throw new HttpError(400, 'Invalid message id');
    const target = await Message.findById(upToMessageId).select('sentAt').lean();
    if (!target) throw new HttpError(404, 'Message not found');
    filter.sentAt = { $lte: target.sentAt };
  }
  const unread = await Message.find(filter).lean();
  if (unread.length === 0) return [];
  const now = new Date();
  await Message.updateMany(
    { _id: { $in: unread.map((m) => m._id) } },
    { $push: { readBy: { userId: oid(userId), readAt: now } } },
  );
  const updated = await Message.find({ _id: { $in: unread.map((m) => m._id) } }).lean();
  return updated.map(toMessageDTO);
}
