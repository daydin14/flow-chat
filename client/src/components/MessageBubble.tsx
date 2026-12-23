import { useState } from 'react';
import type { ClientMessage } from '../types';
import { formatTime } from '../lib/format';
import { deleteMessage, editMessage, reactToMessage } from '../lib/socket';
import { useChatStore } from '../stores/chatStore';

const QUICK_REACTIONS = ['❤️', '😂', '👍', '😮', '😢', '🙏'];

interface MessageBubbleProps {
  message: ClientMessage;
  isMine: boolean;
  senderName: string;
  showSenderName: boolean;
  replyTo: ClientMessage | undefined;
  replyToSenderName: string | undefined;
  otherParticipantIds: string[];
  onReply: (message: ClientMessage) => void;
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
  if (allRead) return <span className="text-sky-400" title="Read">✓✓</span>;
  if (allDelivered) return <span title="Delivered">✓✓</span>;
  return <span title="Sent">✓</span>;
}

export function MessageBubble({
  message,
  isMine,
  senderName,
  showSenderName,
  replyTo,
  replyToSenderName,
  otherParticipantIds,
  onReply,
}: MessageBubbleProps) {
  const me = useChatStore((s) => s.me);
  const [showActions, setShowActions] = useState(false);
  const deleted = Boolean(message.deletedAt);

  const reactionCounts = message.reactions.reduce<Record<string, number>>((acc, r) => {
    acc[r.emoji] = (acc[r.emoji] ?? 0) + 1;
    return acc;
  }, {});
  const myReaction = me ? message.reactions.find((r) => r.userId === me.id)?.emoji : undefined;

  const handleEdit = async () => {
    const body = window.prompt('Edit message', message.body ?? '');
    if (body && body.trim() && body !== message.body) {
      await editMessage(message.id, body.trim()).catch(() => undefined);
    }
    setShowActions(false);
  };

  const handleDelete = async () => {
    if (window.confirm('Delete this message for everyone?')) {
      await deleteMessage(message.id).catch(() => undefined);
    }
    setShowActions(false);
  };

  return (
    <div className={`chat ${isMine ? 'chat-end' : 'chat-start'}`}>
      {showSenderName && !isMine && <div className="chat-header text-xs opacity-60">{senderName}</div>}
      <div
        className={`chat-bubble relative ${isMine ? 'chat-bubble-primary' : ''} ${
          message.status === 'failed' ? 'opacity-60' : ''
        }`}
        onClick={() => !deleted && !message.status && setShowActions((v) => !v)}
      >
        {replyTo && !deleted && (
          <div className="mb-1 rounded bg-black/10 px-2 py-1 text-xs">
            <div className="font-semibold">{replyToSenderName ?? 'Message'}</div>
            <div className="truncate opacity-80">
              {replyTo.deletedAt
                ? 'This message was deleted'
                : replyTo.type === 'image'
                  ? '📷 Photo'
                  : replyTo.body}
            </div>
          </div>
        )}
        {deleted ? (
          <span className="italic opacity-70">This message was deleted</span>
        ) : (
          <>
            {message.type === 'image' && message.mediaUrl && (
              <img
                src={message.mediaUrl}
                alt="Shared"
                className="mb-1 max-h-72 rounded-lg object-cover"
                loading="lazy"
              />
            )}
            {message.body && <p className="whitespace-pre-wrap break-words">{message.body}</p>}
          </>
        )}
        <div className="mt-1 flex items-center justify-end gap-1 text-[11px] opacity-70">
          {message.editedAt && !deleted && <span>edited</span>}
          <span>{formatTime(message.sentAt)}</span>
          {isMine && <Ticks message={message} otherParticipantIds={otherParticipantIds} />}
        </div>

        {Object.keys(reactionCounts).length > 0 && (
          <div className="absolute -bottom-3 right-2 flex gap-1">
            {Object.entries(reactionCounts).map(([emoji, count]) => (
              <span
                key={emoji}
                className={`badge badge-sm shadow ${myReaction === emoji ? 'badge-primary' : 'badge-neutral'}`}
              >
                {emoji} {count > 1 ? count : ''}
              </span>
            ))}
          </div>
        )}
      </div>

      {showActions && !deleted && (
        <div className="chat-footer mt-3 flex flex-wrap items-center gap-1">
          {QUICK_REACTIONS.map((emoji) => (
            <button
              key={emoji}
              className="btn btn-ghost btn-xs"
              onClick={() => {
                void reactToMessage(message.id, emoji).catch(() => undefined);
                setShowActions(false);
              }}
            >
              {emoji}
            </button>
          ))}
          <button
            className="btn btn-ghost btn-xs"
            onClick={() => {
              onReply(message);
              setShowActions(false);
            }}
          >
            Reply
          </button>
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
  );
}
