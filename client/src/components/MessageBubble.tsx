import { useState } from 'react';
import type { ClientMessage } from '../types';
import { formatTime } from '../lib/format';
import {
  deleteMessage,
  editMessage,
  pinMessage,
  reactToMessage,
  starMessage,
} from '../lib/socket';
import { Avatar } from './Avatar';
import { LinkPreviewCard, firstUrl } from './LinkPreviewCard';
import { VoiceMessage } from './VoiceMessage';
import { useChatStore } from '../stores/chatStore';
import { toastError } from '../stores/toastStore';
import { api } from '../lib/api';
import { flowErrorMessage, useFlowConfigured } from '../lib/flow';
import type { FlowTranslation } from '../types';

const QUICK_REACTIONS = ['❤️', '😂', '👍', '😮', '😢', '🙏'];

export type GroupPosition = 'single' | 'first' | 'middle' | 'last';

interface MessageBubbleProps {
  message: ClientMessage;
  isMine: boolean;
  senderName: string;
  senderAvatarUrl?: string | null;
  /** True in group chats (sender names + avatars shown). */
  isGroup: boolean;
  /** Position within a run of consecutive messages from the same sender. */
  groupPosition: GroupPosition;
  replyTo: ClientMessage | undefined;
  replyToSenderName: string | undefined;
  otherParticipantIds: string[];
  onReply: (message: ClientMessage) => void;
  highlighted?: boolean;
}

function Ticks({ message, otherParticipantIds }: { message: ClientMessage; otherParticipantIds: string[] }) {
  if (message.status === 'sending') return <span title="Sending">🕐</span>;
  if (message.status === 'failed') return <span title="Failed to send">⚠️</span>;
  const readIds = new Set(message.readBy.map((r) => r.userId));
  const deliveredIds = new Set(message.deliveredTo.map((d) => d.userId));
  const allRead =
    otherParticipantIds.length > 0 && otherParticipantIds.every((id) => readIds.has(id));
  const allDelivered =
    otherParticipantIds.length > 0 &&
    otherParticipantIds.every((id) => deliveredIds.has(id) || readIds.has(id));
  if (allRead) return <span className="font-bold text-sky-300" title="Read">✓✓</span>;
  if (allDelivered) return <span title="Delivered">✓✓</span>;
  return <span title="Sent">✓</span>;
}

export function MessageBubble({
  message,
  isMine,
  senderName,
  senderAvatarUrl,
  isGroup,
  groupPosition,
  replyTo,
  replyToSenderName,
  otherParticipantIds,
  onReply,
  highlighted,
}: MessageBubbleProps) {
  const me = useChatStore((s) => s.me);
  const flowConfigured = useFlowConfigured();
  const [showActions, setShowActions] = useState(false);
  const [translation, setTranslation] = useState<FlowTranslation | null>(null);
  const [translating, setTranslating] = useState(false);
  const isFlow = message.type === 'flow';
  const deleted = Boolean(message.deletedAt);

  const reactionCounts = message.reactions.reduce<Record<string, number>>((acc, r) => {
    acc[r.emoji] = (acc[r.emoji] ?? 0) + 1;
    return acc;
  }, {});
  const myReaction = me ? message.reactions.find((r) => r.userId === me.id)?.emoji : undefined;
  const hasReactions = Object.keys(reactionCounts).length > 0;

  const handleEdit = async () => {
    const body = window.prompt('Edit message', message.body ?? '');
    if (body && body.trim() && body !== message.body) {
      await editMessage(message.id, body.trim()).catch(() =>
        toastError("Couldn't edit message — try again."),
      );
    }
    setShowActions(false);
  };

  const handleDelete = async () => {
    if (window.confirm('Delete this message for everyone?')) {
      await deleteMessage(message.id).catch(() =>
        toastError("Couldn't delete message — try again."),
      );
    }
    setShowActions(false);
  };

  const handleTranslate = async () => {
    setShowActions(false);
    if (translation) {
      setTranslation(null);
      return;
    }
    setTranslating(true);
    try {
      setTranslation(await api.aiTranslate(message.id));
    } catch (err) {
      toastError(flowErrorMessage(err, "Couldn't translate — try again."));
    } finally {
      setTranslating(false);
    }
  };

  if (message.type === 'system') {
    return (
      <div className="flex justify-center px-4 py-2">
        <span className="rounded-full bg-base-100/70 px-3.5 py-1 text-center text-xs font-medium text-base-content/60 shadow-sm ring-1 ring-base-300/50 backdrop-blur">
          {message.body}
        </span>
      </div>
    );
  }

  const previewUrl = !deleted && message.type === 'text' ? firstUrl(message.body) : null;
  const firstOfGroup = groupPosition === 'single' || groupPosition === 'first';
  const lastOfGroup = groupPosition === 'single' || groupPosition === 'last';

  // Soft 1.35rem bubbles; the outer corners tighten inside a group and the
  // bottom-outer corner becomes the little "tail" on the last bubble.
  const corners = isMine
    ? `rounded-l-[1.35rem] ${firstOfGroup ? 'rounded-tr-[1.35rem]' : 'rounded-tr-lg'} ${
        lastOfGroup ? 'rounded-br-md' : 'rounded-br-lg'
      }`
    : `rounded-r-[1.35rem] ${firstOfGroup ? 'rounded-tl-[1.35rem]' : 'rounded-tl-lg'} ${
        lastOfGroup ? 'rounded-bl-md' : 'rounded-bl-lg'
      }`;

  const mediaOnly =
    !deleted &&
    (message.type === 'image' || message.type === 'gif') &&
    Boolean(message.mediaUrl) &&
    !message.body &&
    !replyTo;

  return (
    <div
      id={`msg-${message.id}`}
      className={`bubble-in scroll-mt-24 px-3 sm:px-4 ${firstOfGroup ? 'mt-3' : 'mt-0.5'} ${
        hasReactions ? 'mb-3.5' : ''
      }`}
    >
      <div className={`flex items-end gap-2 ${isMine ? 'flex-row-reverse' : ''}`}>
        {isFlow ? (
          <span className="w-9 shrink-0">
            {lastOfGroup && (
              <span
                className="flow-gradient flex aspect-square w-9 items-center justify-center rounded-full text-sm shadow-md shadow-indigo-500/30"
                title="Flow AI assistant"
              >
                ✨
              </span>
            )}
          </span>
        ) : (
          isGroup &&
          !isMine && (
            <span className="w-9 shrink-0">
              {lastOfGroup && (
                <Avatar name={senderName} avatarUrl={senderAvatarUrl ?? null} size="sm" />
              )}
            </span>
          )
        )}
        <div className={`flex min-w-0 max-w-[78%] flex-col sm:max-w-[65%] ${isMine ? 'items-end' : 'items-start'}`}>
          {((isGroup && !isMine) || isFlow) && firstOfGroup && (
            <span
              className={`mb-1 ml-3 text-xs font-semibold ${
                isFlow ? 'text-primary' : 'text-base-content/55'
              }`}
            >
              {isFlow ? '✨ Flow' : senderName}
            </span>
          )}
          <div
            title={formatTime(message.sentAt)}
            className={`relative text-[0.95rem] leading-relaxed break-words ${
              mediaOnly ? 'p-1' : 'px-3.5 py-2'
            } ${corners} ${
              isMine
                ? 'flow-gradient text-white shadow-md shadow-indigo-500/25'
                : isFlow
                  ? 'bg-primary/10 text-base-content shadow-sm ring-1 ring-primary/30'
                  : 'bg-base-100 text-base-content shadow-sm ring-1 ring-base-300/60'
            } ${message.status === 'failed' ? 'opacity-60' : ''} ${
              highlighted ? 'ring-2 ring-warning transition-shadow' : ''
            }`}
            onClick={() => !deleted && !message.status && setShowActions((v) => !v)}
          >
            {replyTo && !deleted && (
              <div
                className={`mb-1.5 rounded-2xl border-l-[3px] px-2.5 py-1.5 text-xs ${
                  isMine
                    ? 'border-white/70 bg-white/15'
                    : 'border-primary/60 bg-primary/8'
                }`}
              >
                <div className="font-semibold">{replyToSenderName ?? 'Message'}</div>
                <div className="truncate opacity-80">
                  {replyTo.deletedAt
                    ? 'This message was deleted'
                    : replyTo.type === 'image'
                      ? '📷 Photo'
                      : replyTo.type === 'voice'
                        ? '🎤 Voice message'
                        : replyTo.type === 'gif'
                          ? 'GIF'
                          : replyTo.body}
                </div>
              </div>
            )}
            {deleted ? (
              <span className="italic opacity-70">This message was deleted</span>
            ) : (
              <>
                {(message.type === 'image' || message.type === 'gif') && message.mediaUrl && (
                  <img
                    src={message.mediaUrl}
                    alt={message.type === 'gif' ? 'GIF' : 'Shared'}
                    className={`max-h-72 rounded-[1.1rem] object-cover ${message.body ? 'mb-1.5' : ''}`}
                    loading="lazy"
                  />
                )}
                {message.type === 'voice' && message.mediaUrl && (
                  <VoiceMessage
                    url={message.mediaUrl}
                    durationSec={message.mediaMeta?.durationSec}
                    peaks={message.mediaMeta?.peaks}
                    isMine={isMine}
                  />
                )}
                {message.body && (
                  <p className="whitespace-pre-wrap break-words">{message.body}</p>
                )}
                {previewUrl && <LinkPreviewCard url={previewUrl} isMine={isMine} />}
                {translating && (
                  <p className="mt-1.5 text-xs opacity-70">✨ Translating…</p>
                )}
                {translation && (
                  <div
                    className={`mt-1.5 rounded-2xl border-l-[3px] px-2.5 py-1.5 text-sm ${
                      isMine
                        ? 'border-white/70 bg-white/15'
                        : 'border-primary/60 bg-primary/8'
                    }`}
                  >
                    <p className="whitespace-pre-wrap break-words">{translation.translation}</p>
                    <p className="mt-0.5 text-[11px] opacity-60">
                      ✨ Translated{translation.sourceLanguage ? ` from ${translation.sourceLanguage}` : ''}
                    </p>
                  </div>
                )}
              </>
            )}
            {lastOfGroup && (
              <div
                className={`mt-0.5 flex items-center justify-end gap-1 text-[11px] ${
                  isMine ? 'text-white/85' : 'text-base-content/65'
                } ${mediaOnly ? 'px-2 pb-1' : ''}`}
              >
                {message.pinnedAt && !deleted && <span title="Pinned">📌</span>}
                {message.starredByMe && !deleted && <span title="Starred by you">⭐</span>}
                {message.editedAt && !deleted && <span>edited</span>}
                <span className="tabular-nums">{formatTime(message.sentAt)}</span>
                {isMine && <Ticks message={message} otherParticipantIds={otherParticipantIds} />}
              </div>
            )}

            {hasReactions && (
              <div
                className={`absolute -bottom-3.5 z-10 flex gap-1 ${isMine ? 'right-2' : 'left-2'}`}
              >
                {Object.entries(reactionCounts).map(([emoji, count]) => (
                  <span
                    key={emoji}
                    className={`flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-xs shadow-md ring-1 ${
                      myReaction === emoji
                        ? 'bg-primary/15 ring-primary/50'
                        : 'bg-base-100 ring-base-300/70'
                    }`}
                  >
                    {emoji}
                    {count > 1 && (
                      <span className="font-semibold text-base-content/70">{count}</span>
                    )}
                  </span>
                ))}
              </div>
            )}
          </div>

          {showActions && !deleted && (
            <div
              className={`pop-in ${hasReactions ? 'mt-5' : 'mt-2'} flex flex-wrap items-center gap-0.5 rounded-full bg-base-100/95 px-1.5 py-1 shadow-lg ring-1 ring-base-300/60 backdrop-blur ${
                isMine ? 'flex-row-reverse' : ''
              }`}
            >
              {QUICK_REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  className="rounded-full px-1.5 py-0.5 text-base transition-transform hover:scale-125"
                  onClick={() => {
                    void reactToMessage(message.id, emoji).catch(() =>
                      toastError("Couldn't add reaction — try again."),
                    );
                    setShowActions(false);
                  }}
                >
                  {emoji}
                </button>
              ))}
              <span className="mx-0.5 h-4 w-px bg-base-300" />
              <button
                className="btn btn-ghost btn-xs"
                onClick={() => {
                  onReply(message);
                  setShowActions(false);
                }}
              >
                Reply
              </button>
              <button
                className="btn btn-ghost btn-xs"
                onClick={() => {
                  void pinMessage(message.id, !message.pinnedAt).catch(() =>
                    toastError(
                      message.pinnedAt
                        ? "Couldn't unpin message — try again."
                        : "Couldn't pin message — try again.",
                    ),
                  );
                  setShowActions(false);
                }}
              >
                {message.pinnedAt ? 'Unpin' : 'Pin'}
              </button>
              <button
                className="btn btn-ghost btn-xs"
                onClick={() => {
                  void starMessage(message.id, !message.starredByMe).catch(() =>
                    toastError(
                      message.starredByMe
                        ? "Couldn't unstar message — try again."
                        : "Couldn't star message — try again."
                    ),
                  );
                  setShowActions(false);
                }}
              >
                {message.starredByMe ? 'Unstar' : 'Star'}
              </button>
              {flowConfigured && message.body && (
                <button
                  className="btn btn-ghost btn-xs"
                  onClick={() => void handleTranslate()}
                  disabled={translating}
                >
                  {translation ? 'Hide translation' : '✨ Translate'}
                </button>
              )}
              {isMine && message.type === 'text' && (
                <button className="btn btn-ghost btn-xs" onClick={handleEdit}>
                  Edit
                </button>
              )}
              {isMine && (
                <button className="btn btn-ghost btn-xs text-error" onClick={handleDelete}>
                  Delete
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
