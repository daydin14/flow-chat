import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api';
import { formatLastSeen } from '../lib/format';
import { markRead, pinMessage } from '../lib/socket';
import { useChatStore } from '../stores/chatStore';
import type { ClientMessage, ConversationDTO, MessageDTO } from '../types';
import { Avatar } from './Avatar';
import { conversationAvatar, conversationTitle } from './ChatList';
import { Composer } from './Composer';
import { GroupSettingsModal } from './GroupSettingsModal';
import { MessageBubble } from './MessageBubble';
import { SearchPanel } from './SearchPanel';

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
  const pinned = useChatStore((s) => s.pinnedByConv[conversation.id]) ?? [];
  const setPinned = useChatStore((s) => s.setPinned);
  const typingIds = useChatStore((s) => s.typingByConv[conversation.id]) ?? [];
  const onlineUserIds = useChatStore((s) => s.onlineUserIds);
  const lastSeenByUser = useChatStore((s) => s.lastSeenByUser);

  const [loading, setLoading] = useState(false);
  const [replyTo, setReplyTo] = useState<ClientMessage | null>(null);
  const [showSearch, setShowSearch] = useState(false);
  const [showPinned, setShowPinned] = useState(false);
  const [showGroupSettings, setShowGroupSettings] = useState(false);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const loadedForRef = useRef<string | null>(null);
  const stickToBottomRef = useRef(true);

  const nameById = useMemo(
    () => new Map(conversation.participants.map((p) => [p.id, p.displayName])),
    [conversation.participants],
  );
  const otherParticipantIds = useMemo(
    () => conversation.participants.filter((p) => p.id !== me?.id).map((p) => p.id),
    [conversation.participants, me?.id],
  );

  // Initial history + pinned load.
  useEffect(() => {
    if (loadedForRef.current === conversation.id) return;
    loadedForRef.current = conversation.id;
    stickToBottomRef.current = true;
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
    api
      .listPinned(conversation.id)
      .then(({ messages: pinnedMessages }) => setPinned(conversation.id, pinnedMessages))
      .catch(() => undefined);
  }, [conversation.id, setMessages, setPinned]);

  // Keep pinned to the bottom as messages arrive (unless user scrolled up
  // to read history / jumped to a search result).
  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickToBottomRef.current) el.scrollTop = el.scrollHeight;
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

  const loadOlder = async (): Promise<string | null> => {
    const cursor = useChatStore.getState().nextCursorByConv[conversation.id];
    if (!cursor) return null;
    const { messages: older, nextCursor: next } = await api.listMessages(conversation.id, cursor);
    prependMessages(conversation.id, older, next);
    return next;
  };

  /** Scrolls to a message, loading older history pages until it appears. */
  const jumpToMessage = async (target: MessageDTO) => {
    stickToBottomRef.current = false;
    const isLoaded = () =>
      (useChatStore.getState().messagesByConv[conversation.id] ?? []).some(
        (m) => m.id === target.id,
      );
    for (let i = 0; i < 40 && !isLoaded(); i++) {
      const next = await loadOlder().catch(() => null);
      if (!next && !isLoaded()) break;
    }
    setHighlightedId(target.id);
    requestAnimationFrame(() => {
      document
        .getElementById(`msg-${target.id}`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    setTimeout(() => setHighlightedId((id) => (id === target.id ? null : id)), 3000);
  };

  const messageById = new Map((messages ?? []).map((m) => [m.id, m]));
  const pinnedPreview = (m: MessageDTO) =>
    m.type === 'image'
      ? '📷 Photo'
      : m.type === 'voice'
        ? '🎤 Voice message'
        : m.type === 'gif'
          ? 'GIF'
          : (m.body ?? '');

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-2 border-b border-base-300 px-3 py-2">
        <button className="btn btn-ghost btn-sm md:hidden" onClick={onBack} aria-label="Back">
          ←
        </button>
        <button
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
          onClick={() => conversation.type === 'group' && setShowGroupSettings(true)}
          title={conversation.type === 'group' ? 'Group settings' : undefined}
        >
          <Avatar
            name={conversationTitle(conversation, me.id)}
            avatarUrl={conversationAvatar(conversation, me.id)}
            online={other ? onlineUserIds.includes(other.id) : undefined}
          />
          <span className="min-w-0">
            <span className="block truncate font-semibold">
              {conversationTitle(conversation, me.id)}
            </span>
            <span
              className={`block truncate text-xs ${typingNames.length ? 'text-success' : 'opacity-60'}`}
            >
              {subtitle}
            </span>
          </span>
        </button>
        <button
          className={`btn btn-ghost btn-sm ${showSearch ? 'btn-active' : ''}`}
          onClick={() => setShowSearch((v) => !v)}
          title="Search messages"
          aria-label="Search messages"
        >
          🔍
        </button>
        <button
          className={`btn btn-ghost btn-sm ${showPinned ? 'btn-active' : ''}`}
          onClick={() => setShowPinned((v) => !v)}
          title="Pinned messages"
          aria-label="Pinned messages"
        >
          📌{pinned.length > 0 ? <span className="badge badge-xs">{pinned.length}</span> : null}
        </button>
        {conversation.type === 'group' && (
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => setShowGroupSettings(true)}
            title="Group settings"
            aria-label="Group settings"
          >
            ⚙️
          </button>
        )}
      </header>

      {showSearch && (
        <SearchPanel
          conversationId={conversation.id}
          nameById={nameById}
          onJump={(message) => void jumpToMessage(message)}
          onClose={() => setShowSearch(false)}
        />
      )}

      {pinned.length > 0 && !showPinned && (
        <button
          className="flex items-center gap-2 border-b border-base-300 bg-base-200/60 px-3 py-1.5 text-left text-sm"
          onClick={() => void jumpToMessage(pinned[0])}
          title="Jump to pinned message"
        >
          <span>📌</span>
          <span className="min-w-0 flex-1 truncate">
            <span className="font-semibold">{nameById.get(pinned[0].senderId) ?? 'Pinned'}: </span>
            {pinnedPreview(pinned[0])}
          </span>
          {pinned.length > 1 && <span className="badge badge-sm">+{pinned.length - 1}</span>}
        </button>
      )}

      {showPinned && (
        <div className="border-b border-base-300 bg-base-200/60 px-3 py-2">
          <div className="mb-1 flex items-center justify-between">
            <span className="font-semibold">📌 Pinned messages</span>
            <button
              className="btn btn-ghost btn-xs"
              onClick={() => setShowPinned(false)}
              aria-label="Close pinned"
            >
              ✕
            </button>
          </div>
          {pinned.length === 0 && (
            <p className="py-1 text-sm opacity-60">
              Nothing pinned yet. Tap a message and choose Pin.
            </p>
          )}
          <div className="max-h-56 overflow-y-auto">
            {pinned.map((message) => (
              <div key={message.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-base-200">
                <button
                  className="min-w-0 flex-1 text-left"
                  onClick={() => void jumpToMessage(message)}
                >
                  <span className="block truncate text-sm">
                    <span className="font-semibold">
                      {nameById.get(message.senderId) ?? 'Unknown'}:{' '}
                    </span>
                    {pinnedPreview(message)}
                  </span>
                </button>
                <button
                  className="btn btn-ghost btn-xs"
                  onClick={() => void pinMessage(message.id, false).catch(() => undefined)}
                >
                  Unpin
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-3 py-4"
        onScroll={(e) => {
          const el = e.currentTarget;
          stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        {loading && (
          <div className="flex justify-center py-8">
            <span className="loading loading-spinner loading-md" />
          </div>
        )}
        {!loading && nextCursor && (
          <div className="mb-4 flex justify-center">
            <button className="btn btn-ghost btn-xs" onClick={() => void loadOlder()}>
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
            highlighted={highlightedId === message.id}
          />
        ))}
      </div>

      <Composer
        conversationId={conversation.id}
        replyTo={replyTo}
        replyToSenderName={replyTo ? nameById.get(replyTo.senderId) : undefined}
        onClearReply={() => setReplyTo(null)}
      />

      {showGroupSettings && conversation.type === 'group' && (
        <GroupSettingsModal
          conversation={conversation}
          onClose={() => setShowGroupSettings(false)}
        />
      )}
    </div>
  );
}
