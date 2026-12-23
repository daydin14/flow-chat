import { useState } from 'react';
import { useChatStore } from '../stores/chatStore';
import type { ConversationDTO } from '../types';
import { Avatar } from './Avatar';
import { formatListTime } from '../lib/format';

export function conversationTitle(conversation: ConversationDTO, meId: string): string {
  if (conversation.type === 'group') return conversation.name ?? 'Group chat';
  const other = conversation.participants.find((p) => p.id !== meId);
  return other?.displayName ?? 'Unknown user';
}

export function conversationAvatar(conversation: ConversationDTO, meId: string): string | null {
  if (conversation.type === 'group') return conversation.avatarUrl;
  return conversation.participants.find((p) => p.id !== meId)?.avatarUrl ?? null;
}

interface ChatListProps {
  onSelect: (conversationId: string) => void;
  onNewChat: () => void;
  onProfile: () => void;
  onStarred: () => void;
}

export function ChatList({ onSelect, onNewChat, onProfile, onStarred }: ChatListProps) {
  const me = useChatStore((s) => s.me);
  const conversations = useChatStore((s) => s.conversations);
  const activeId = useChatStore((s) => s.activeConversationId);
  const typingByConv = useChatStore((s) => s.typingByConv);
  const onlineUserIds = useChatStore((s) => s.onlineUserIds);
  const [filter, setFilter] = useState('');

  if (!me) return null;

  const visible = conversations.filter((conversation) =>
    conversationTitle(conversation, me.id)
      .toLowerCase()
      .includes(filter.trim().toLowerCase()),
  );

  return (
    <div className="flex h-full flex-col bg-base-100">
      <header className="glass z-10 px-4 pt-4 pb-3 shadow-[0_1px_0_0] shadow-base-300/50">
        <div className="flex items-center gap-2">
          <button
            onClick={onProfile}
            className="shrink-0 rounded-full transition-transform hover:scale-105"
            title="Your profile"
          >
            <Avatar name={me.displayName} avatarUrl={me.avatarUrl} />
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="flow-gradient-text text-base leading-tight font-bold whitespace-nowrap">
              Dave's Flow Chat
            </h1>
            <p className="truncate text-xs text-base-content/55">{me.displayName}</p>
          </div>
          <button
            className="btn btn-ghost btn-circle btn-sm"
            onClick={onStarred}
            title="Starred messages"
            aria-label="Starred messages"
          >
            ⭐
          </button>
          <button
            className="btn btn-primary btn-sm shrink-0 px-3 shadow-md shadow-indigo-500/25 transition-transform hover:scale-[1.03] active:scale-95"
            onClick={onNewChat}
          >
            New chat
          </button>
        </div>
        <label className="mt-3 flex items-center gap-2 rounded-full bg-base-200/80 px-3.5 py-2 ring-1 ring-transparent transition focus-within:bg-base-100 focus-within:ring-primary/40">
          <span className="text-sm opacity-50">🔍</span>
          <input
            className="w-full bg-transparent text-sm outline-none placeholder:text-base-content/55"
            placeholder="Search chats…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            aria-label="Search chats"
          />
          {filter && (
            <button
              className="text-xs text-base-content/50 hover:text-base-content"
              onClick={() => setFilter('')}
              aria-label="Clear search"
            >
              ✕
            </button>
          )}
        </label>
      </header>

      <div className="flex-1 overflow-y-auto px-2 py-2">
        {conversations.length === 0 && (
          <div className="flex flex-col items-center px-6 py-14 text-center">
            <div className="flow-gradient flex h-16 w-16 items-center justify-center rounded-[1.4rem] text-3xl shadow-lg shadow-indigo-500/30">
              💬
            </div>
            <p className="mt-4 font-semibold">No conversations yet</p>
            <p className="mt-1 text-sm text-base-content/55">
              Tap “New chat” to find someone by name or email.
            </p>
          </div>
        )}
        {conversations.length > 0 && visible.length === 0 && (
          <p className="p-6 text-center text-sm text-base-content/55">
            No chats match “{filter.trim()}”.
          </p>
        )}
        {visible.map((conversation) => {
          const title = conversationTitle(conversation, me.id);
          const other =
            conversation.type === 'direct'
              ? conversation.participants.find((p) => p.id !== me.id)
              : undefined;
          const typing = (typingByConv[conversation.id] ?? []).filter((id) => id !== me.id);
          const active = activeId === conversation.id;
          const unread = conversation.unreadCount > 0;
          return (
            <button
              key={conversation.id}
              onClick={() => onSelect(conversation.id)}
              className={`flex w-full items-center gap-3 rounded-3xl px-3 py-2.5 text-left transition ${
                active
                  ? 'bg-primary/10 shadow-sm ring-1 ring-primary/15'
                  : 'hover:bg-base-200/70'
              }`}
            >
              <Avatar
                name={title}
                avatarUrl={conversationAvatar(conversation, me.id)}
                online={other ? onlineUserIds.includes(other.id) : undefined}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <span className={`truncate ${unread ? 'font-bold' : 'font-semibold'}`}>
                    {title}
                  </span>
                  {conversation.lastMessage && (
                    <span
                      className={`shrink-0 text-[11px] tabular-nums ${
                        unread ? 'font-bold text-primary' : 'text-base-content/45'
                      }`}
                    >
                      {formatListTime(conversation.lastMessage.sentAt)}
                    </span>
                  )}
                </div>
                <div className="mt-0.5 flex items-center justify-between gap-2">
                  <span
                    className={`truncate text-sm ${
                      typing.length > 0
                        ? 'font-medium text-emerald-500 italic'
                        : unread
                          ? 'font-medium text-base-content/85'
                          : 'text-base-content/55'
                    }`}
                  >
                    {typing.length > 0
                      ? 'typing…'
                      : (conversation.lastMessage?.preview ?? 'Say hello 👋')}
                  </span>
                  {unread && (
                    <span className="flow-gradient flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 text-[11px] font-bold text-white shadow-sm shadow-indigo-500/30">
                      {conversation.unreadCount}
                    </span>
                  )}
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
