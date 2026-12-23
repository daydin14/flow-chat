import { io, type Socket } from 'socket.io-client';
import { API_URL } from './api';
import { useChatStore } from '../stores/chatStore';
import type { ConversationDTO, MediaMeta, MessageDTO, MessageType } from '../types';

let socket: Socket | null = null;

type Ack<T> = { ok: true; data: T } | { ok: false; error: string };

function emitWithAck<T>(event: string, payload: unknown): Promise<T> {
  return new Promise((resolve, reject) => {
    if (!socket?.connected) {
      reject(new Error('Not connected'));
      return;
    }
    socket.timeout(15_000).emit(event, payload, (err: Error | null, ack: Ack<T>) => {
      if (err) reject(new Error('Server did not respond'));
      else if (!ack.ok) reject(new Error(ack.error));
      else resolve(ack.data);
    });
  });
}

export function connectSocket(token: string): Socket {
  disconnectSocket();
  socket = io(API_URL, {
    auth: { token },
    transports: ['websocket', 'polling'],
  });

  const store = useChatStore;

  socket.on('message:new', (message: MessageDTO) => {
    store.getState().addMessage(message);
    // If the chat is open, immediately mark it read.
    const { activeConversationId, me } = store.getState();
    if (activeConversationId === message.conversationId && me && message.senderId !== me.id) {
      void markRead(message.conversationId, message.id).catch(() => undefined);
    }
  });

  socket.on('message:updated', (message: MessageDTO) => {
    store.getState().updateMessage(message);
  });

  socket.on(
    'typing',
    (payload: { conversationId: string; userId: string; isTyping: boolean }) => {
      store.getState().setTyping(payload.conversationId, payload.userId, payload.isTyping);
    },
  );

  socket.on(
    'flow:thinking',
    (payload: { conversationId: string; thinking: boolean }) => {
      store.getState().setFlowThinking(payload.conversationId, payload.thinking);
    },
  );

  socket.on('presence:snapshot', (payload: { onlineUserIds: string[] }) => {
    store.getState().setOnlineSnapshot(payload.onlineUserIds);
  });

  socket.on(
    'presence',
    (payload: { userId: string; online: boolean; lastSeenAt: string | null }) => {
      store.getState().setPresence(payload.userId, payload.online, payload.lastSeenAt);
    },
  );

  socket.on('conversation:updated', (conversation: ConversationDTO) => {
    store.getState().upsertConversation(conversation);
  });

  socket.on('conversation:removed', (payload: { conversationId: string }) => {
    store.getState().removeConversation(payload.conversationId);
  });

  return socket;
}

export function disconnectSocket() {
  socket?.disconnect();
  socket = null;
}

export interface SendPayload {
  conversationId: string;
  clientTempId: string;
  type: MessageType;
  body?: string;
  mediaUrl?: string;
  mediaMeta?: MediaMeta;
  replyToId?: string;
}

export function sendMessage(
  payload: SendPayload,
): Promise<{ clientTempId: string; message: MessageDTO }> {
  return emitWithAck('message:send', payload);
}

export function markRead(conversationId: string, messageId: string): Promise<unknown> {
  return emitWithAck('message:read', { conversationId, messageId });
}

export function reactToMessage(messageId: string, emoji: string): Promise<MessageDTO> {
  return emitWithAck('message:react', { messageId, emoji });
}

export function editMessage(messageId: string, body: string): Promise<MessageDTO> {
  return emitWithAck('message:edit', { messageId, body });
}

export function deleteMessage(messageId: string): Promise<MessageDTO> {
  return emitWithAck('message:delete', { messageId });
}

export function emitTyping(conversationId: string, isTyping: boolean) {
  socket?.emit(isTyping ? 'typing:start' : 'typing:stop', { conversationId });
}

export function pinMessage(messageId: string, pinned: boolean): Promise<MessageDTO> {
  return emitWithAck('message:pin', { messageId, pinned });
}

export function starMessage(messageId: string, starred: boolean): Promise<MessageDTO> {
  return emitWithAck('message:star', { messageId, starred });
}
