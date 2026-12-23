export type MessageType = 'text' | 'image' | 'voice' | 'file' | 'system';

export interface MediaMeta {
  width?: number;
  height?: number;
  durationSec?: number;
  sizeBytes?: number;
  mimeType?: string;
}

export interface UserDTO {
  id: string;
  displayName: string;
  email: string;
  avatarUrl: string | null;
  about: string | null;
  lastSeenAt: string;
}

export interface ConversationDTO {
  id: string;
  type: 'direct' | 'group';
  name: string | null;
  avatarUrl: string | null;
  participants: UserDTO[];
  lastMessage: {
    messageId: string;
    senderId: string;
    preview: string;
    sentAt: string;
  } | null;
  unreadCount: number;
  updatedAt: string;
}

export interface MessageDTO {
  id: string;
  conversationId: string;
  senderId: string;
  type: MessageType;
  body: string | null;
  mediaUrl: string | null;
  mediaMeta: MediaMeta | null;
  replyToId: string | null;
  reactions: { userId: string; emoji: string }[];
  readBy: { userId: string; readAt: string }[];
  deliveredTo: { userId: string; deliveredAt: string }[];
  editedAt: string | null;
  deletedAt: string | null;
  sentAt: string;
}

/** A message as held by the client, including optimistic-send state. */
export interface ClientMessage extends MessageDTO {
  clientTempId?: string;
  status?: 'sending' | 'failed';
}
