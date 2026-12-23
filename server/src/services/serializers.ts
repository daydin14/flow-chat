import type { ConversationDTO, MessageDTO, UserDTO } from '../types.js';

// Loose structural types: serializers accept Mongoose docs or plain objects.
interface UserLike {
  _id: unknown;
  displayName: string;
  email: string;
  avatarUrl?: string | null;
  about?: string | null;
  lastSeenAt: Date;
}

interface ConversationLike {
  _id: unknown;
  type: 'direct' | 'group';
  name?: string | null;
  avatarUrl?: string | null;
  createdBy?: unknown;
  lastMessage?: {
    messageId: unknown;
    senderId: unknown;
    preview: string;
    sentAt: Date;
  } | null;
  updatedAt: Date;
}

interface MessageLike {
  _id: unknown;
  conversationId: unknown;
  senderId: unknown;
  type: MessageDTO['type'];
  body?: string | null;
  mediaUrl?: string | null;
  mediaMeta?: {
    width?: number | null;
    height?: number | null;
    durationSec?: number | null;
    sizeBytes?: number | null;
    mimeType?: string | null;
    peaks?: number[] | null;
  } | null;
  replyToId?: unknown;
  reactions: { userId: unknown; emoji: string }[];
  readBy: { userId: unknown; readAt: Date }[];
  deliveredTo: { userId: unknown; deliveredAt: Date }[];
  editedAt?: Date | null;
  deletedAt?: Date | null;
  pinnedAt?: Date | null;
  pinnedBy?: unknown;
  starredBy?: unknown[];
  sentAt: Date;
}

const id = (v: unknown): string => String(v);
const iso = (d: Date): string => new Date(d).toISOString();

export function toUserDTO(user: UserLike): UserDTO {
  return {
    id: id(user._id),
    displayName: user.displayName,
    email: user.email,
    avatarUrl: user.avatarUrl ?? null,
    about: user.about ?? null,
    lastSeenAt: iso(user.lastSeenAt),
  };
}

export function toConversationDTO(
  conversation: ConversationLike,
  participants: UserLike[],
  unreadCount: number,
): ConversationDTO {
  return {
    id: id(conversation._id),
    type: conversation.type,
    name: conversation.name ?? null,
    avatarUrl: conversation.avatarUrl ?? null,
    participants: participants.map(toUserDTO),
    createdBy: conversation.createdBy ? id(conversation.createdBy) : '',
    lastMessage: conversation.lastMessage
      ? {
          messageId: id(conversation.lastMessage.messageId),
          senderId: id(conversation.lastMessage.senderId),
          preview: conversation.lastMessage.preview,
          sentAt: iso(conversation.lastMessage.sentAt),
        }
      : null,
    unreadCount,
    updatedAt: iso(conversation.updatedAt),
  };
}

/**
 * @param viewerId When given, the DTO carries the viewer's private
 * `starredByMe`. Room-wide broadcasts omit it so star state never leaks.
 */
export function toMessageDTO(message: MessageLike, viewerId?: string): MessageDTO {
  const deleted = Boolean(message.deletedAt);
  return {
    id: id(message._id),
    conversationId: id(message.conversationId),
    senderId: id(message.senderId),
    type: message.type,
    body: deleted ? null : (message.body ?? null),
    mediaUrl: deleted ? null : (message.mediaUrl ?? null),
    mediaMeta:
      deleted || !message.mediaMeta
        ? null
        : {
            width: message.mediaMeta.width ?? undefined,
            height: message.mediaMeta.height ?? undefined,
            durationSec: message.mediaMeta.durationSec ?? undefined,
            sizeBytes: message.mediaMeta.sizeBytes ?? undefined,
            mimeType: message.mediaMeta.mimeType ?? undefined,
            peaks: message.mediaMeta.peaks ?? undefined,
          },
    replyToId: message.replyToId ? id(message.replyToId) : null,
    reactions: message.reactions.map((r) => ({ userId: id(r.userId), emoji: r.emoji })),
    readBy: message.readBy.map((r) => ({ userId: id(r.userId), readAt: iso(r.readAt) })),
    deliveredTo: message.deliveredTo.map((d) => ({
      userId: id(d.userId),
      deliveredAt: iso(d.deliveredAt),
    })),
    editedAt: message.editedAt ? iso(message.editedAt) : null,
    deletedAt: message.deletedAt ? iso(message.deletedAt) : null,
    pinnedAt: !deleted && message.pinnedAt ? iso(message.pinnedAt) : null,
    pinnedBy: !deleted && message.pinnedBy ? id(message.pinnedBy) : null,
    ...(viewerId !== undefined
      ? { starredByMe: (message.starredBy ?? []).some((u) => id(u) === viewerId) }
      : {}),
    sentAt: iso(message.sentAt),
  };
}
