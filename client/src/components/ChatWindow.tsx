import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api';
import { formatLastSeen } from '../lib/format';
import { markRead, pinMessage } from '../lib/socket';
import { toastError } from '../stores/toastStore';
import { useChatStore } from '../stores/chatStore';
import type { ClientMessage, ConversationDTO, MessageDTO } from '../types';
import { Avatar } from './Avatar';
import { conversationAvatar, conversationTitle } from './ChatList';
import { Composer } from './Composer';
import { GroupSettingsModal } from './GroupSettingsModal';
import { MessageBubble, type GroupPosition } from './MessageBubble';
import { SearchPanel } from './SearchPanel';
import { FlowPanel } from './FlowPanel';
import { useFlowConfigured } from '../lib/flow';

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
  const [showFlow, setShowFlow] = useState(false);
  const flowConfigured = useFlowConfigured();
  const flowThinking = useChatStore((s) => s.flowThinkingByConv[conversation.id]) ?? false;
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
    setShowFlow(false);
    setLoading(true);
    api
      .listMessages(conversation.id)
      .then(({ messages: history, nextCursor: cursor }) => {
        setMessages(conversation.id, history, cursor);
        const last = history[history.length - 1];
        if (last) void markRead(conversation.id, last.id).catch(() => undefined);
      })
      .catch(() => toastError("Couldn't load messages — check your connection and reopen the chat."))
      .finally(() => setLoading(false));
    api
      .listPinned(conversation.id)
      .then(({ messages: pinnedMessages }) => setPinned(conversation.id, pinnedMessages))
      .catch(() => toastError("Couldn't load pinned messages."));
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

  const avatarById = new Map(conversation.participants.map((p) => [p.id, p.avatarUrl]));
  const allMessages = messages ?? [];
  const sameRun = (a: ClientMessage, b: ClientMessage) =>
    a.senderId === b.senderId &&
    a.type !== 'system' &&
    b.type !== 'system' &&
    new Date(a.sentAt).toDateString() === new Date(b.sentAt).toDateString() &&
    Math.abs(new Date(b.sentAt).getTime() - new Date(a.sentAt).getTime()) < 5 * 60 * 1000;
  const groupPosition = (index: number): GroupPosition => {
    const prev = allMessages[index - 1];
    const next = allMessages[index + 1];
    const withPrev = prev ? sameRun(prev, allMessages[index]) : false;
    const withNext = next ? sameRun(allMessages[index], next) : false;
    if (withPrev && withNext) return 'middle';
    if (withPrev) return 'last';
    if (withNext) return 'first';
    return 'single';
  };
  const dateLabel = (iso: string) => {
    const date = new Date(iso);
    const now = new Date();
    if (date.toDateString() === now.toDateString()) return 'Today';
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
    return date.toLocaleDateString([], {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric',
    });
  };

  return (
    <div className="chat-bg flex h-full flex-col">
      <header className="glass z-10 flex items-center gap-1.5 px-3 py-2.5 shadow-[0_1px_0_0] shadow-base-300/50">
        <button
          className="btn btn-ghost btn-circle btn-sm md:hidden"
          onClick={onBack}
          aria-label="Back"
        >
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
              className={`block truncate text-xs ${
                typingNames.length
                  ? 'font-medium text-emerald-500'
                  : 'text-base-content/55'
              }`}
            >
              {subtitle}
            </span>
          </span>
        </button>
        {flowConfigured && (
          <button
            className={`btn btn-ghost btn-circle btn-sm ${showFlow ? 'bg-primary/12 text-primary' : ''}`}
            onClick={() => setShowFlow((v) => !v)}
            title="Flow AI assistant"
            aria-label="Flow AI assistant"
          >
            ✨
          </button>
        )}
        <button
          className={`btn btn-ghost btn-circle btn-sm ${showSearch ? 'bg-primary/12 text-primary' : ''}`}
          onClick={() => setShowSearch((v) => !v)}
          title="Search messages"
          aria-label="Search messages"
        >
          🔍
        </button>
        <button
          className={`btn btn-ghost btn-circle btn-sm relative ${showPinned ? 'bg-primary/12 text-primary' : ''}`}
          onClick={() => setShowPinned((v) => !v)}
          title="Pinned messages"
          aria-label="Pinned messages"
        >
          📌
          {pinned.length > 0 ? (
            <span className="flow-gradient absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold text-white">
              {pinned.length}
            </span>
          ) : null}
        </button>
        {conversation.type === 'group' && (
          <button
            className="btn btn-ghost btn-circle btn-sm"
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

      {showFlow && flowConfigured && (
        <FlowPanel conversationId={conversation.id} onClose={() => setShowFlow(false)} />
      )}

      {pinned.length > 0 && !showPinned && (
        <button
          className="glass mx-3 mt-2 flex items-center gap-2 rounded-2xl px-3.5 py-2 text-left text-sm shadow-sm ring-1 ring-base-300/50 transition hover:shadow"
          onClick={() => void jumpToMessage(pinned[0])}
          title="Jump to pinned message"
        >
          <span>📌</span>
          <span className="min-w-0 flex-1 truncate">
            <span className="font-semibold">{nameById.get(pinned[0].senderId) ?? 'Pinned'}: </span>
            {pinnedPreview(pinned[0])}
          </span>
          {pinned.length > 1 && (
            <span className="rounded-full bg-primary/12 px-2 py-0.5 text-xs font-semibold text-primary">
              +{pinned.length - 1}
            </span>
          )}
        </button>
      )}

      {showPinned && (
        <div className="glass pop-in mx-3 mt-2 rounded-3xl px-4 py-3 shadow-md ring-1 ring-base-300/50">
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
              <div key={message.id} className="flex items-center gap-2 rounded-2xl px-2.5 py-1.5 transition hover:bg-base-200/80">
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
                  onClick={() =>
                      void pinMessage(message.id, false).catch(() =>
                        toastError("Couldn't unpin message — try again."),
                      )
                    }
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
        className="flex-1 overflow-y-auto py-4"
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
          <div className="mb-2 flex justify-center">
            <button
              className="rounded-full bg-base-100/80 px-3.5 py-1 text-xs font-medium text-base-content/60 shadow-sm ring-1 ring-base-300/50 backdrop-blur transition hover:text-base-content"
              onClick={() => void loadOlder()}
            >
              Load older messages
            </button>
          </div>
        )}
        {!loading && (messages ?? []).length === 0 && (
          <div className="flex flex-col items-center px-6 py-14 text-center">
            <div className="flow-gradient flex h-16 w-16 items-center justify-center rounded-[1.4rem] text-3xl shadow-lg shadow-indigo-500/30">
              💬
            </div>
            <p className="mt-4 font-semibold">No messages yet</p>
            <p className="mt-1 text-sm text-base-content/55">Say hello 👋</p>
          </div>
        )}
        {allMessages.map((message, index) => {
          const prev = allMessages[index - 1];
          const newDay =
            !prev ||
            new Date(prev.sentAt).toDateString() !== new Date(message.sentAt).toDateString();
          return (
            <div key={message.id}>
              {newDay && (
                <div className="flex justify-center px-4 pt-4 pb-1">
                  <span className="rounded-full bg-base-100/75 px-3 py-0.5 text-[11px] font-semibold tracking-wide text-base-content/55 uppercase shadow-sm ring-1 ring-base-300/50 backdrop-blur">
                    {dateLabel(message.sentAt)}
                  </span>
                </div>
              )}
              <MessageBubble
                message={message}
                isMine={message.senderId === me.id}
                senderName={message.type === 'flow' ? 'Flow' : (nameById.get(message.senderId) ?? 'Unknown')}
                senderAvatarUrl={avatarById.get(message.senderId) ?? null}
                isGroup={conversation.type === 'group'}
                groupPosition={groupPosition(index)}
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
            </div>
          );
        })}
        {flowThinking && (
          <div className="bubble-in mt-3 px-3 sm:px-4" aria-label="Flow is thinking">
            <div className="flex w-fit items-center gap-2 rounded-[1.35rem] rounded-bl-md bg-primary/10 px-4 py-2.5 text-sm shadow-sm ring-1 ring-primary/25">
              <span>✨</span>
              <span className="font-medium text-base-content/70">Flow is thinking</span>
              <span className="typing-dot h-1.5 w-1.5 rounded-full bg-primary/70" />
              <span className="typing-dot h-1.5 w-1.5 rounded-full bg-primary/70" />
              <span className="typing-dot h-1.5 w-1.5 rounded-full bg-primary/70" />
            </div>
          </div>
        )}
        {typingNames.length > 0 && (
          <div className="bubble-in mt-3 px-3 sm:px-4" aria-label={`${typingNames.join(', ')} typing`}>
            <div className="flex w-fit items-center gap-1.5 rounded-[1.35rem] rounded-bl-md bg-base-100 px-4 py-3 shadow-sm ring-1 ring-base-300/60">
              <span className="typing-dot h-2 w-2 rounded-full bg-base-content/60" />
              <span className="typing-dot h-2 w-2 rounded-full bg-base-content/60" />
              <span className="typing-dot h-2 w-2 rounded-full bg-base-content/60" />
            </div>
          </div>
        )}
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
