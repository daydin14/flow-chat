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

  if (!me) return null;

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-3 border-b border-base-300 px-4 py-3">
        <button onClick={onProfile} className="shrink-0" title="Your profile">
          <Avatar name={me.displayName} avatarUrl={me.avatarUrl} />
        </button>
        <div className="min-w-0 flex-1">
          <h1 className="truncate font-bold">Dave's Flow Chat</h1>
          <p className="truncate text-xs opacity-60">{me.displayName}</p>
        </div>
        <button
          className="btn btn-ghost btn-sm"
          onClick={onStarred}
          title="Starred messages"
          aria-label="Starred messages"
        >
          ⭐
        </button>
        <button className="btn btn-primary btn-sm" onClick={onNewChat}>
          New chat
        </button>
      </header>

      <div className="flex-1 overflow-y-auto">
        {conversations.length === 0 && (
          <p className="p-6 text-center text-sm opacity-60">
            No conversations yet. Tap “New chat” to find someone by name or email.
          </p>
        )}
        {conversations.map((conversation) => {
          const title = conversationTitle(conversation, me.id);
          const other =
            conversation.type === 'direct'
              ? conversation.participants.find((p) => p.id !== me.id)
              : undefined;
          const typing = (typingByConv[conversation.id] ?? []).filter((id) => id !== me.id);
          return (
            <button
              key={conversation.id}
              onClick={() => onSelect(conversation.id)}
              className={`flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-base-200 ${
                activeId === conversation.id ? 'bg-base-200' : ''
              }`}
            >
              <Avatar
                name={title}
                avatarUrl={conversationAvatar(conversation, me.id)}
                online={other ? onlineUserIds.includes(other.id) : undefined}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="truncate font-semibold">{title}</span>
                  {conversation.lastMessage && (
                    <span className="shrink-0 text-xs opacity-60">
                      {formatListTime(conversation.lastMessage.sentAt)}
                    </span>
                  )}
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`truncate text-sm ${
                      typing.length > 0 ? 'text-success italic' : 'opacity-60'
                    }`}
                  >
                    {typing.length > 0
                      ? 'typing…'
                      : (conversation.lastMessage?.preview ?? 'Say hello 👋')}
                  </span>
                  {conversation.unreadCount > 0 && (
                    <span className="badge badge-primary badge-sm shrink-0">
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
