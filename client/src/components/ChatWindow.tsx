import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api';
import { formatLastSeen } from '../lib/format';
import { markRead } from '../lib/socket';
import { useChatStore } from '../stores/chatStore';
import type { ClientMessage, ConversationDTO } from '../types';
import { Avatar } from './Avatar';
import { conversationAvatar, conversationTitle } from './ChatList';
import { Composer } from './Composer';
import { MessageBubble } from './MessageBubble';

interface ChatWindowProps {
  conversation: ConversationDTO;
  onBack: () => void;
}

export function ChatWindow({ conversation, onBack }: ChatWindowProps) {
  const me = useChatStore((s) => s.me);
  const messages = useChatStore((s) => s.messagesByConv[conversation.id]);
  const nextCursor = useChatStore((s) => s.nextCursorByConv[conversation.id]);
  const setMessages = useChatStore((s) => s.setMessages);
  const prependMessages = useChatStore((s) => s.prependMessages);
  const typingIds = useChatStore((s) => s.typingByConv[conversation.id]) ?? [];
  const onlineUserIds = useChatStore((s) => s.onlineUserIds);
  const lastSeenByUser = useChatStore((s) => s.lastSeenByUser);

  const [loading, setLoading] = useState(false);
  const [replyTo, setReplyTo] = useState<ClientMessage | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const loadedForRef = useRef<string | null>(null);

  const nameById = useMemo(
    () => new Map(conversation.participants.map((p) => [p.id, p.displayName])),
    [conversation.participants],
  );
  const otherParticipantIds = useMemo(
    () => conversation.participants.filter((p) => p.id !== me?.id).map((p) => p.id),
    [conversation.participants, me?.id],
  );

  // Initial history load.
  useEffect(() => {
    if (loadedForRef.current === conversation.id) return;
    loadedForRef.current = conversation.id;
    setLoading(true);
    api
      .listMessages(conversation.id)
      .then(({ messages: history, nextCursor: cursor }) => {
        setMessages(conversation.id, history, cursor);
        const last = history[history.length - 1];
        if (last) void markRead(conversation.id, last.id).catch(() => undefined);
      })
      .catch(() => undefined)
      .finally(() => setLoading(false));
  }, [conversation.id, setMessages]);

  // Keep pinned to the bottom as messages arrive.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages?.length, conversation.id]);

  if (!me) return null;

  const other =
    conversation.type === 'direct'
      ? conversation.participants.find((p) => p.id !== me.id)
      : undefined;
  const typingNames = typingIds
    .filter((id) => id !== me.id)
    .map((id) => nameById.get(id) ?? 'Someone');

  const subtitle =
    typingNames.length > 0
      ? `${typingNames.join(', ')} typing…`
      : conversation.type === 'group'
        ? conversation.participants.map((p) => (p.id === me.id ? 'You' : p.displayName)).join(', ')
        : other && onlineUserIds.includes(other.id)
          ? 'online'
          : other
            ? formatLastSeen(lastSeenByUser[other.id] ?? other.lastSeenAt)
            : '';

  const loadOlder = async () => {
    if (!nextCursor) return;
    const { messages: older, nextCursor: cursor } = await api.listMessages(
      conversation.id,
      nextCursor,
    );
    prependMessages(conversation.id, older, cursor);
  };

  const messageById = new Map((messages ?? []).map((m) => [m.id, m]));

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-3 border-b border-base-300 px-3 py-2">
        <button className="btn btn-ghost btn-sm md:hidden" onClick={onBack} aria-label="Back">
          ←
        </button>
        <Avatar
          name={conversationTitle(conversation, me.id)}
          avatarUrl={conversationAvatar(conversation, me.id)}
          online={other ? onlineUserIds.includes(other.id) : undefined}
        />
        <div className="min-w-0">
          <div className="truncate font-semibold">{conversationTitle(conversation, me.id)}</div>
          <div className={`truncate text-xs ${typingNames.length ? 'text-success' : 'opacity-60'}`}>
            {subtitle}
          </div>
        </div>
      </header>

      <div ref={scrollRef} className="flex-1 overflow-y-auto px-3 py-4">
        {loading && (
          <div className="flex justify-center py-8">
            <span className="loading loading-spinner loading-md" />
          </div>
        )}
        {!loading && nextCursor && (
          <div className="mb-4 flex justify-center">
            <button className="btn btn-ghost btn-xs" onClick={loadOlder}>
              Load older messages
            </button>
          </div>
        )}
        {!loading && (messages ?? []).length === 0 && (
          <p className="py-8 text-center text-sm opacity-60">
            No messages yet — say hello 👋
          </p>
        )}
        {(messages ?? []).map((message) => (
          <MessageBubble
            key={message.id}
            message={message}
            isMine={message.senderId === me.id}
            senderName={nameById.get(message.senderId) ?? 'Unknown'}
            showSenderName={conversation.type === 'group'}
            replyTo={message.replyToId ? messageById.get(message.replyToId) : undefined}
            replyToSenderName={
              message.replyToId
                ? nameById.get(messageById.get(message.replyToId)?.senderId ?? '')
                : undefined
            }
            otherParticipantIds={otherParticipantIds}
            onReply={setReplyTo}
          />
        ))}
      </div>

      <Composer
        conversationId={conversation.id}
        replyTo={replyTo}
        replyToSenderName={replyTo ? nameById.get(replyTo.senderId) : undefined}
        onClearReply={() => setReplyTo(null)}
      />
    </div>
  );
}
