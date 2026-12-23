export type MessageType = 'text' | 'image' | 'voice' | 'gif' | 'file' | 'system' | 'flow';

export interface MediaMeta {
  width?: number;
  height?: number;
  durationSec?: number;
  sizeBytes?: number;
  mimeType?: string;
  /** Voice-note waveform: ~32 normalized peak values (0..1). */
  peaks?: number[];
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
  /** Creator; for groups this is the admin who can remove other members. */
  createdBy: string;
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
  /** Pin state is shared by the whole conversation. */
  pinnedAt: string | null;
  pinnedBy: string | null;
  /** Star state is private: only set when serialized for a specific viewer.
   *  Room-wide broadcasts omit it; clients keep their last known value. */
  starredByMe?: boolean;
  sentAt: string;
}

export interface LinkPreviewDTO {
  url: string;
  title: string | null;
  description: string | null;
  imageUrl: string | null;
  siteName: string | null;
}

export interface GifDTO {
  id: string;
  title: string;
  /** Full-size GIF URL sent as the message media. */
  url: string;
  /** Smaller preview for the picker grid. */
  previewUrl: string;
  width: number;
  height: number;
}

/** A message as held by the client, including optimistic-send state. */
export interface ClientMessage extends MessageDTO {
  clientTempId?: string;
  status?: 'sending' | 'failed';
}

/* ---------------- Phase 3: Flow AI ---------------- */

export interface FlowActionItem {
  text: string;
  owner: string | null;
}

export interface FlowTranslation {
  translation: string;
  sourceLanguage: string | null;
}
