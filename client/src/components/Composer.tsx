import { useEffect, useRef, useState } from 'react';
import type { ClientMessage } from '../types';
import { uploadImage } from '../lib/api';
import { emitTyping, sendMessage } from '../lib/socket';
import { useChatStore } from '../stores/chatStore';

interface ComposerProps {
  conversationId: string;
  replyTo: ClientMessage | null;
  replyToSenderName: string | undefined;
  onClearReply: () => void;
}

export function Composer({ conversationId, replyTo, replyToSenderName, onClearReply }: ComposerProps) {
  const me = useChatStore((s) => s.me);
  const addMessage = useChatStore((s) => s.addMessage);
  const replaceTempMessage = useChatStore((s) => s.replaceTempMessage);
  const markTempFailed = useChatStore((s) => s.markTempFailed);

  const [text, setText] = useState('');
  const [sendingImage, setSendingImage] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const typingTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isTypingRef = useRef(false);

  useEffect(() => {
    setText('');
    onClearReply();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId]);

  const stopTyping = () => {
    if (isTypingRef.current) {
      emitTyping(conversationId, false);
      isTypingRef.current = false;
    }
    if (typingTimeout.current) clearTimeout(typingTimeout.current);
  };

  const handleChange = (value: string) => {
    setText(value);
    if (!isTypingRef.current) {
      emitTyping(conversationId, true);
      isTypingRef.current = true;
    }
    if (typingTimeout.current) clearTimeout(typingTimeout.current);
    typingTimeout.current = setTimeout(stopTyping, 2500);
  };

  const optimisticSend = async (payload: {
    type: 'text' | 'image';
    body?: string;
    mediaUrl?: string;
    mediaMeta?: ClientMessage['mediaMeta'];
  }) => {
    if (!me) return;
    const clientTempId = crypto.randomUUID();
    const temp: ClientMessage = {
      id: clientTempId,
      clientTempId,
      status: 'sending',
      conversationId,
      senderId: me.id,
      type: payload.type,
      body: payload.body ?? null,
      mediaUrl: payload.mediaUrl ?? null,
      mediaMeta: payload.mediaMeta ?? null,
      replyToId: replyTo?.id ?? null,
      reactions: [],
      readBy: [],
      deliveredTo: [],
      editedAt: null,
      deletedAt: null,
      sentAt: new Date().toISOString(),
    };
    addMessage(temp);
    try {
      const { message } = await sendMessage({
        conversationId,
        clientTempId,
        type: payload.type,
        body: payload.body,
        mediaUrl: payload.mediaUrl,
        mediaMeta: payload.mediaMeta ?? undefined,
        replyToId: replyTo?.id,
      });
      replaceTempMessage(clientTempId, message);
    } catch {
      markTempFailed(clientTempId);
    }
  };

  const handleSend = async () => {
    const body = text.trim();
    if (!body) return;
    setText('');
    stopTyping();
    const reply = replyTo;
    onClearReply();
    void reply;
    await optimisticSend({ type: 'text', body });
  };

  const handleImage = async (file: File) => {
    setError(null);
    setSendingImage(true);
    try {
      const uploaded = await uploadImage(file);
      await optimisticSend({
        type: 'image',
        body: text.trim() || undefined,
        mediaUrl: uploaded.url,
        mediaMeta: {
          width: uploaded.width,
          height: uploaded.height,
          sizeBytes: uploaded.sizeBytes,
          mimeType: file.type,
        },
      });
      setText('');
      onClearReply();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Image upload failed');
    } finally {
      setSendingImage(false);
    }
  };

  return (
    <div className="border-t border-base-300 px-3 py-2">
      {replyTo && (
        <div className="mb-2 flex items-center gap-2 rounded bg-base-200 px-3 py-2 text-sm">
          <div className="min-w-0 flex-1">
            <div className="font-semibold">Replying to {replyToSenderName ?? 'message'}</div>
            <div className="truncate opacity-70">
              {replyTo.type === 'image' ? '📷 Photo' : replyTo.body}
            </div>
          </div>
          <button className="btn btn-ghost btn-xs" onClick={onClearReply} aria-label="Cancel reply">
            ✕
          </button>
        </div>
      )}
      {error && <div className="mb-2 text-sm text-error">{error}</div>}
      <div className="flex items-end gap-2">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void handleImage(file);
            e.target.value = '';
          }}
        />
        <button
          className="btn btn-ghost btn-circle"
          onClick={() => fileInputRef.current?.click()}
          disabled={sendingImage}
          title="Send a photo"
        >
          {sendingImage ? <span className="loading loading-spinner loading-sm" /> : '📷'}
        </button>
        <textarea
          className="textarea textarea-bordered max-h-32 flex-1 resize-none"
          rows={1}
          placeholder="Message…"
          value={text}
          onChange={(e) => handleChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void handleSend();
            }
          }}
        />
        <button className="btn btn-primary btn-circle" onClick={handleSend} disabled={!text.trim()}>
          ➤
        </button>
      </div>
    </div>
  );
}
