import { Types } from 'mongoose';
import { Conversation } from '../models/Conversation.js';
import { Message } from '../models/Message.js';
import { User } from '../models/User.js';
import {
  applyPin,
  applyStar,
  buildSearchFilter,
  canManageGroup,
  canRemoveMember,
  directConversationKey,
  messagePreview,
  type GroupLike,
} from './logic.js';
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
    // System notices and deleted messages never count as unread.
    type: { $ne: 'system' },
    deletedAt: null,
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
  if (!Types.ObjectId.isValid(otherUserId)) throw new HttpError(404, 'User not found');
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
  if (unique.some((id) => !Types.ObjectId.isValid(id))) {
    throw new HttpError(404, 'One or more users not found');
  }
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
    messages: page.map((m) => toMessageDTO(m, userId)).reverse(), // oldest → newest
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
  if (input.replyToId) {
    if (!Types.ObjectId.isValid(input.replyToId)) {
      throw new HttpError(400, 'Invalid replyToId');
    }
    const target = await Message.findById(input.replyToId).select('conversationId').lean();
    if (!target || String(target.conversationId) !== input.conversationId) {
      throw new HttpError(400, 'Reply target is not in this conversation');
    }
  }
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
    type: { $ne: 'system' },
    deletedAt: null,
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
  return updated.map((m) => toMessageDTO(m, userId));
}

/* ------------------------------------------------------------------ */
/* Phase 2                                                             */
/* ------------------------------------------------------------------ */

/** In-conversation message search, newest first, cursor-paginated. */
export async function searchMessages(
  conversationId: string,
  userId: string,
  query: string,
  cursor: string | undefined,
  limit: number,
): Promise<{ messages: MessageDTO[]; nextCursor: string | null }> {
  await requireParticipant(conversationId, userId);
  if (cursor && Number.isNaN(new Date(cursor).getTime())) {
    throw new HttpError(400, 'Invalid cursor');
  }
  const filter = buildSearchFilter(conversationId, query, cursor);
  filter.conversationId = oid(conversationId);
  const docs = await Message.find(filter).sort({ sentAt: -1 }).limit(limit + 1).lean();
  const hasMore = docs.length > limit;
  const page = hasMore ? docs.slice(0, limit) : docs;
  return {
    messages: page.map((m) => toMessageDTO(m, userId)),
    nextCursor: hasMore ? page[page.length - 1].sentAt.toISOString() : null,
  };
}

/** Pinned messages in a conversation, most recently pinned first. */
export async function listPinnedMessages(
  conversationId: string,
  userId: string,
): Promise<MessageDTO[]> {
  await requireParticipant(conversationId, userId);
  const docs = await Message.find({
    conversationId: oid(conversationId),
    pinnedAt: { $ne: null },
    deletedAt: null,
  })
    .sort({ pinnedAt: -1 })
    .limit(50)
    .lean();
  return docs.map((m) => toMessageDTO(m, userId));
}

/** The viewer's starred messages across conversations they still belong to
 *  (leaving/being removed revokes access to that history, stars included). */
export async function listStarredMessages(userId: string): Promise<MessageDTO[]> {
  const myConversations = await Conversation.find({ participantIds: oid(userId) })
    .select('_id')
    .lean();
  const docs = await Message.find({
    starredBy: oid(userId),
    deletedAt: null,
    conversationId: { $in: myConversations.map((c) => c._id) },
  })
    .sort({ sentAt: -1 })
    .limit(100)
    .lean();
  return docs.map((m) => toMessageDTO(m, userId));
}

async function loadMessageForParticipant(messageId: string, userId: string) {
  if (!Types.ObjectId.isValid(messageId)) throw new HttpError(404, 'Message not found');
  const message = await Message.findById(messageId);
  if (!message) throw new HttpError(404, 'Message not found');
  await requireParticipant(String(message.conversationId), userId);
  return message;
}

/** Pin/unpin (conversation-wide). Returns the broadcast DTO (no star state). */
export async function setMessagePinned(
  messageId: string,
  userId: string,
  pinned: boolean,
): Promise<MessageDTO> {
  const message = await loadMessageForParticipant(messageId, userId);
  let next: { pinnedAt: Date | null; pinnedBy: string | null };
  try {
    next = applyPin(
      {
        pinnedAt: message.pinnedAt ?? null,
        pinnedBy: message.pinnedBy ? String(message.pinnedBy) : null,
        deletedAt: message.deletedAt,
      },
      userId,
      pinned,
      new Date(),
    );
  } catch (err) {
    throw new HttpError(400, err instanceof Error ? err.message : 'Cannot pin message');
  }
  message.pinnedAt = next.pinnedAt;
  message.pinnedBy = (next.pinnedBy ? oid(next.pinnedBy) : null) as typeof message.pinnedBy;
  await message.save();
  return toMessageDTO(message.toObject());
}

/** Star/unstar (private to the viewer). Returns DTO with starredByMe set —
 *  callers must send this only to the acting user, never the whole room. */
export async function setMessageStarred(
  messageId: string,
  userId: string,
  starred: boolean,
): Promise<MessageDTO> {
  const message = await loadMessageForParticipant(messageId, userId);
  const next = applyStar((message.starredBy ?? []).map(String), userId, starred);
  message.starredBy = next.map(oid) as unknown as typeof message.starredBy;
  await message.save();
  return toMessageDTO(message.toObject(), userId);
}

/** Saves a system message (group membership changes etc.) and bumps the
 *  conversation's last-message preview. */
export async function saveSystemMessage(
  conversationId: string,
  actorId: string,
  body: string,
): Promise<MessageDTO> {
  const now = new Date();
  const doc = await Message.create({
    conversationId: oid(conversationId),
    senderId: oid(actorId),
    type: 'system',
    body,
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
          senderId: oid(actorId),
          preview: body.slice(0, 200),
          sentAt: now,
        },
        updatedAt: now,
      },
    },
  );
  return toMessageDTO(doc.toObject());
}

function asGroupLike(conversation: {
  type: 'direct' | 'group';
  createdBy: unknown;
  participantIds: unknown[];
}): GroupLike {
  return {
    type: conversation.type,
    createdBy: String(conversation.createdBy),
    participantIds: conversation.participantIds.map(String),
  };
}

async function displayNameOf(userId: string): Promise<string> {
  const user = await User.findById(userId).select('displayName').lean();
  return user?.displayName ?? 'Someone';
}

export interface GroupChangeResult {
  conversation: ConversationDTO;
  systemMessage: MessageDTO;
  /** Participant ids to notify with conversation:updated. */
  notifyUserIds: string[];
  /** User who left/was removed and should lose the conversation, if any. */
  removedUserId?: string;
}

async function finishGroupChange(
  conversationId: string,
  actorId: string,
  systemBody: string,
  notifyUserIds: string[],
  removedUserId?: string,
): Promise<GroupChangeResult> {
  const systemMessage = await saveSystemMessage(conversationId, actorId, systemBody);
  // DTO from the actor's perspective; unread counts differ per user but the
  // client reconciles its own count for the open chat, and list fetches are
  // authoritative. Per-user DTOs are built by the route when needed.
  const conversation = await getConversationDTO(conversationId, actorId);
  return { conversation, systemMessage, notifyUserIds, removedUserId };
}

/** Rename a group and/or change its avatar. Any participant may do this. */
export async function updateGroup(
  conversationId: string,
  userId: string,
  patch: { name?: string; avatarUrl?: string | null },
): Promise<GroupChangeResult> {
  const conversation = await requireParticipant(conversationId, userId);
  if (!canManageGroup(asGroupLike(conversation), userId)) {
    throw new HttpError(403, 'Only group participants can manage this group');
  }
  const actorName = await displayNameOf(userId);
  const changes: string[] = [];
  const set: Record<string, unknown> = {};
  if (patch.name !== undefined && patch.name !== conversation.name) {
    set.name = patch.name;
    changes.push(`${actorName} renamed the group to “${patch.name}”`);
  }
  if (patch.avatarUrl !== undefined && patch.avatarUrl !== conversation.avatarUrl) {
    set.avatarUrl = patch.avatarUrl;
    changes.push(`${actorName} changed the group photo`);
  }
  if (Object.keys(set).length > 0) {
    await Conversation.updateOne({ _id: oid(conversationId) }, { $set: set });
  }
  const notify = conversation.participantIds.map(String);
  return finishGroupChange(
    conversationId,
    userId,
    changes.join(' · ') || `${actorName} updated the group`,
    notify,
  );
}

/** Add members to a group. Any participant may add. */
export async function addGroupMembers(
  conversationId: string,
  userId: string,
  newMemberIds: string[],
): Promise<GroupChangeResult> {
  const conversation = await requireParticipant(conversationId, userId);
  if (!canManageGroup(asGroupLike(conversation), userId)) {
    throw new HttpError(403, 'Only group participants can add members');
  }
  const existing = new Set(conversation.participantIds.map(String));
  const toAdd = [...new Set(newMemberIds)].filter((id) => !existing.has(id));
  if (toAdd.length === 0) throw new HttpError(400, 'Those users are already in the group');
  if (toAdd.some((id) => !Types.ObjectId.isValid(id))) {
    throw new HttpError(404, 'One or more users not found');
  }
  const found = await User.find({ _id: { $in: toAdd.map(oid) } })
    .select('displayName')
    .lean();
  if (found.length !== toAdd.length) throw new HttpError(404, 'One or more users not found');

  await Conversation.updateOne(
    { _id: oid(conversationId) },
    { $addToSet: { participantIds: { $each: toAdd.map(oid) } } },
  );
  const actorName = await displayNameOf(userId);
  const names = found.map((u) => u.displayName).join(', ');
  return finishGroupChange(
    conversationId,
    userId,
    `${actorName} added ${names}`,
    [...existing, ...toAdd],
  );
}

/** Remove a member (admin only) or leave (target === actor). */
export async function removeGroupMember(
  conversationId: string,
  userId: string,
  targetId: string,
): Promise<GroupChangeResult> {
  const conversation = await requireParticipant(conversationId, userId);
  if (!canRemoveMember(asGroupLike(conversation), userId, targetId)) {
    throw new HttpError(
      403,
      userId === targetId
        ? 'You cannot leave this conversation'
        : 'Only the group admin can remove other members',
    );
  }
  await Conversation.updateOne(
    { _id: oid(conversationId) },
    { $pull: { participantIds: oid(targetId) } },
  );
  const actorName = await displayNameOf(userId);
  const targetName = await displayNameOf(targetId);
  const body =
    userId === targetId ? `${actorName} left the group` : `${actorName} removed ${targetName}`;
  const remaining = conversation.participantIds.map(String).filter((id) => id !== targetId);
  return finishGroupChange(conversationId, userId, body, remaining, targetId);
}
