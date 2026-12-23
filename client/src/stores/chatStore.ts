import { create } from 'zustand';
import type { ClientMessage, ConversationDTO, MessageDTO, UserDTO } from '../types';
import { mergeAckMessage, mergeIncomingMessage } from '../lib/messageMerge';

interface ChatState {
  me: UserDTO | null;
  conversations: ConversationDTO[];
  messagesByConv: Record<string, ClientMessage[]>;
  nextCursorByConv: Record<string, string | null>;
  activeConversationId: string | null;
  typingByConv: Record<string, string[]>;
  flowThinkingByConv: Record<string, boolean>;
  pinnedByConv: Record<string, MessageDTO[]>;
  onlineUserIds: string[];
  lastSeenByUser: Record<string, string>;
  serverWaking: boolean;

  setMe: (me: UserDTO | null) => void;
  setServerWaking: (waking: boolean) => void;
  setConversations: (conversations: ConversationDTO[]) => void;
  upsertConversation: (conversation: ConversationDTO) => void;
  setActiveConversation: (id: string | null) => void;
  setMessages: (conversationId: string, messages: MessageDTO[], nextCursor: string | null) => void;
  prependMessages: (
    conversationId: string,
    messages: MessageDTO[],
    nextCursor: string | null,
  ) => void;
  addMessage: (message: ClientMessage) => void;
  replaceTempMessage: (clientTempId: string, message: MessageDTO) => void;
  markTempFailed: (clientTempId: string) => void;
  applyLocalPreview: (message: ClientMessage) => void;
  updateMessage: (message: MessageDTO) => void;
  setTyping: (conversationId: string, userId: string, isTyping: boolean) => void;
  setFlowThinking: (conversationId: string, thinking: boolean) => void;
  setPinned: (conversationId: string, messages: MessageDTO[]) => void;
  removeConversation: (conversationId: string) => void;
  setOnlineSnapshot: (userIds: string[]) => void;
  setPresence: (userId: string, online: boolean, lastSeenAt: string | null) => void;
  reset: () => void;
}

const sortConversations = (list: ConversationDTO[]) =>
  [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

export const useChatStore = create<ChatState>((set) => ({
  me: null,
  conversations: [],
  messagesByConv: {},
  nextCursorByConv: {},
  activeConversationId: null,
  typingByConv: {},
  flowThinkingByConv: {},
  pinnedByConv: {},
  onlineUserIds: [],
  lastSeenByUser: {},
  serverWaking: false,

  setMe: (me) => set({ me }),
  setServerWaking: (serverWaking) => set({ serverWaking }),
  setConversations: (conversations) => set({ conversations: sortConversations(conversations) }),
  upsertConversation: (conversation) =>
    set((state) => {
      const existing = state.conversations.find((c) => c.id === conversation.id);
      // The server's unread count is authoritative except for the open chat,
      // which the user is actively reading.
      const merged =
        state.activeConversationId === conversation.id
          ? { ...conversation, unreadCount: 0 }
          : conversation;
      const list = existing
        ? state.conversations.map((c) => (c.id === conversation.id ? merged : c))
        : [...state.conversations, merged];
      return { conversations: sortConversations(list) };
    }),
  setActiveConversation: (activeConversationId) =>
    set((state) => ({
      activeConversationId,
      conversations: state.conversations.map((c) =>
        c.id === activeConversationId ? { ...c, unreadCount: 0 } : c,
      ),
    })),
  setMessages: (conversationId, messages, nextCursor) =>
    set((state) => ({
      messagesByConv: { ...state.messagesByConv, [conversationId]: messages },
      nextCursorByConv: { ...state.nextCursorByConv, [conversationId]: nextCursor },
    })),
  prependMessages: (conversationId, messages, nextCursor) =>
    set((state) => {
      const existing = state.messagesByConv[conversationId] ?? [];
      const known = new Set(existing.map((m) => m.id));
      return {
        messagesByConv: {
          ...state.messagesByConv,
          [conversationId]: [...messages.filter((m) => !known.has(m.id)), ...existing],
        },
        nextCursorByConv: { ...state.nextCursorByConv, [conversationId]: nextCursor },
      };
    }),
  addMessage: (message) =>
    set((state) => {
      const existing = state.messagesByConv[message.conversationId] ?? [];
      // Optimistic temps append as-is; server messages reconcile against
      // any pending temp so broadcast + ack never double-render a send.
      const next = message.clientTempId
        ? existing.some((m) => m.id === message.id)
          ? existing
          : [...existing, message]
        : mergeIncomingMessage(existing, message, state.me?.id ?? null);
      if (next === existing) return state;
      return {
        messagesByConv: { ...state.messagesByConv, [message.conversationId]: next },
      };
    }),
  replaceTempMessage: (clientTempId, message) =>
    set((state) => {
      const existing = state.messagesByConv[message.conversationId] ?? [];
      const next = mergeAckMessage(existing, clientTempId, message);
      if (next === existing) return state;
      return {
        messagesByConv: { ...state.messagesByConv, [message.conversationId]: next },
      };
    }),
  markTempFailed: (clientTempId) =>
    set((state) => {
      const messagesByConv = { ...state.messagesByConv };
      for (const [convId, messages] of Object.entries(messagesByConv)) {
        messagesByConv[convId] = messages.map((m) =>
          m.clientTempId === clientTempId ? { ...m, status: 'failed' as const } : m,
        );
      }
      return { messagesByConv };
    }),
  applyLocalPreview: (message) =>
    set((state) => ({
      conversations: sortConversations(
        state.conversations.map((c) =>
          c.id === message.conversationId
            ? {
                ...c,
                updatedAt: message.sentAt,
                lastMessage: {
                  messageId: message.id,
                  senderId: message.senderId,
                  preview:
                    message.type === 'image'
                      ? '📷 Photo'
                      : message.type === 'voice'
                        ? '🎤 Voice message'
                        : message.type === 'gif'
                          ? 'GIF'
                          : (message.body ?? '').slice(0, 200),
                  sentAt: message.sentAt,
                },
              }
            : c,
        ),
      ),
    })),
  updateMessage: (message) =>
    set((state) => {
      const existing = state.messagesByConv[message.conversationId];
      // Room broadcasts omit the private starredByMe; keep our known value.
      const merge = (m: ClientMessage): ClientMessage =>
        m.id === message.id
          ? { ...message, starredByMe: message.starredByMe ?? m.starredByMe }
          : m;
      const pinned = state.pinnedByConv[message.conversationId];
      let pinnedByConv = state.pinnedByConv;
      if (pinned) {
        const without = pinned.filter((m) => m.id !== message.id);
        const next =
          message.pinnedAt && !message.deletedAt
            ? [message, ...without].sort((a, b) =>
                (b.pinnedAt ?? '').localeCompare(a.pinnedAt ?? ''),
              )
            : without;
        pinnedByConv = { ...pinnedByConv, [message.conversationId]: next };
      }
      if (!existing) return { pinnedByConv };
      return {
        pinnedByConv,
        messagesByConv: {
          ...state.messagesByConv,
          [message.conversationId]: existing.map(merge),
        },
      };
    }),
  setTyping: (conversationId, userId, isTyping) =>
    set((state) => {
      const current = state.typingByConv[conversationId] ?? [];
      const next = isTyping
        ? [...new Set([...current, userId])]
        : current.filter((id) => id !== userId);
      return { typingByConv: { ...state.typingByConv, [conversationId]: next } };
    }),
  setFlowThinking: (conversationId, thinking) =>
    set((state) => ({
      flowThinkingByConv: { ...state.flowThinkingByConv, [conversationId]: thinking },
    })),
  setPinned: (conversationId, messages) =>
    set((state) => ({ pinnedByConv: { ...state.pinnedByConv, [conversationId]: messages } })),
  removeConversation: (conversationId) =>
    set((state) => {
      const messagesByConv = { ...state.messagesByConv };
      delete messagesByConv[conversationId];
      const pinnedByConv = { ...state.pinnedByConv };
      delete pinnedByConv[conversationId];
      return {
        conversations: state.conversations.filter((c) => c.id !== conversationId),
        messagesByConv,
        pinnedByConv,
        activeConversationId:
          state.activeConversationId === conversationId ? null : state.activeConversationId,
      };
    }),
  setOnlineSnapshot: (onlineUserIds) => set({ onlineUserIds }),
  setPresence: (userId, online, lastSeenAt) =>
    set((state) => ({
      onlineUserIds: online
        ? [...new Set([...state.onlineUserIds, userId])]
        : state.onlineUserIds.filter((id) => id !== userId),
      lastSeenByUser: lastSeenAt
        ? { ...state.lastSeenByUser, [userId]: lastSeenAt }
        : state.lastSeenByUser,
    })),
  reset: () =>
    set({
      me: null,
      conversations: [],
      messagesByConv: {},
      nextCursorByConv: {},
      activeConversationId: null,
      typingByConv: {},
      flowThinkingByConv: {},
      pinnedByConv: {},
      onlineUserIds: [],
      lastSeenByUser: {},
    }),
}));
