import { useEffect, useRef, useState } from 'react';
import type { ClientMessage, GifDTO } from '../types';
import { api, uploadImage, uploadVoice } from '../lib/api';
import { emitTyping, sendMessage } from '../lib/socket';
import { useChatStore } from '../stores/chatStore';
import { EmojiPicker } from './EmojiPicker';
import { GifPicker } from './GifPicker';
import { flowErrorMessage, useFlowConfigured } from '../lib/flow';
import { toastError } from '../stores/toastStore';

interface ComposerProps {
  conversationId: string;
  replyTo: ClientMessage | null;
  replyToSenderName: string | undefined;
  onClearReply: () => void;
}

type Panel = 'emoji' | 'gif' | null;

/** Computes ~32 normalized waveform peaks from a recorded blob. */
async function computePeaks(blob: Blob): Promise<number[] | undefined> {
  try {
    const ctx = new AudioContext();
    const buffer = await ctx.decodeAudioData(await blob.arrayBuffer());
    const channel = buffer.getChannelData(0);
    const bars = 32;
    const per = Math.max(1, Math.floor(channel.length / bars));
    const peaks: number[] = [];
    for (let i = 0; i < bars; i++) {
      let max = 0;
      for (let j = i * per; j < Math.min(channel.length, (i + 1) * per); j++) {
        max = Math.max(max, Math.abs(channel[j]));
      }
      peaks.push(Math.min(1, Math.max(0.08, max)));
    }
    await ctx.close().catch(() => undefined);
    return peaks;
  } catch {
    return undefined; // player falls back to generated bars
  }
}

export function Composer({ conversationId, replyTo, replyToSenderName, onClearReply }: ComposerProps) {
  const me = useChatStore((s) => s.me);
  const addMessage = useChatStore((s) => s.addMessage);
  const replaceTempMessage = useChatStore((s) => s.replaceTempMessage);
  const markTempFailed = useChatStore((s) => s.markTempFailed);
  const applyLocalPreview = useChatStore((s) => s.applyLocalPreview);

  const [text, setText] = useState('');
  const [panel, setPanel] = useState<Panel>(null);
  const [gifConfigured, setGifConfigured] = useState<boolean | null>(null);
  const flowConfigured = useFlowConfigured();
  const [smartReplies, setSmartReplies] = useState<string[] | null>(null);
  const [loadingReplies, setLoadingReplies] = useState(false);
  const [sendingMedia, setSendingMedia] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const typingTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isTypingRef = useRef(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recordStartRef = useRef(0);
  const recordTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const discardRef = useRef(false);

  useEffect(() => {
    setText('');
    setPanel(null);
    setSmartReplies(null);
    onClearReply();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId]);

  // Learn once whether GIFs are configured so the button can hide itself.
  useEffect(() => {
    let cancelled = false;
    api
      .featuredGifs()
      .then((data) => {
        if (!cancelled) setGifConfigured(data.configured);
      })
      .catch(() => {
        if (!cancelled) setGifConfigured(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(
    () => () => {
      if (recordTimerRef.current) clearInterval(recordTimerRef.current);
      recorderRef.current?.stream.getTracks().forEach((t) => t.stop());
    },
    [],
  );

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
    type: 'text' | 'image' | 'voice' | 'gif';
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
      pinnedAt: null,
      pinnedBy: null,
      starredByMe: false,
      sentAt: new Date().toISOString(),
    };
    addMessage(temp);
    applyLocalPreview(temp);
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
    setPanel(null);
    stopTyping();
    onClearReply();
    await optimisticSend({ type: 'text', body });
  };

  const handleImage = async (file: File) => {
    setError(null);
    setSendingMedia(true);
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
      // Includes the clear "media uploads are not configured" server error
      // when Cloudinary env vars are unset.
      setError(err instanceof Error ? err.message : 'Image upload failed');
    } finally {
      setSendingMedia(false);
    }
  };

  const handleGif = async (gif: GifDTO) => {
    setPanel(null);
    onClearReply();
    await optimisticSend({
      type: 'gif',
      mediaUrl: gif.url,
      mediaMeta: { width: gif.width, height: gif.height, mimeType: 'image/gif' },
    });
  };

  /* ---------------- voice notes ---------------- */

  const startRecording = async () => {
    setError(null);
    setPanel(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Voice recording is not supported in this browser.');
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setError('Microphone access was denied — allow it in your browser to send voice notes.');
      return;
    }
    const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find(
      (t) => MediaRecorder.isTypeSupported(t),
    );
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    chunksRef.current = [];
    discardRef.current = false;
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunksRef.current.push(e.data);
    };
    recorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      if (recordTimerRef.current) clearInterval(recordTimerRef.current);
      setRecording(false);
      const durationSec = Math.max(1, Math.round((Date.now() - recordStartRef.current) / 1000));
      if (discardRef.current) return;
      const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
      void sendVoice(blob, durationSec);
    };
    recorderRef.current = recorder;
    recordStartRef.current = Date.now();
    setRecordSeconds(0);
    setRecording(true);
    recorder.start();
    recordTimerRef.current = setInterval(() => {
      const elapsed = Math.floor((Date.now() - recordStartRef.current) / 1000);
      setRecordSeconds(elapsed);
      if (elapsed >= 300) recorderRef.current?.stop(); // 5-minute cap
    }, 250);
  };

  const sendVoice = async (blob: Blob, durationSec: number) => {
    setSendingMedia(true);
    setError(null);
    try {
      const [uploaded, peaks] = await Promise.all([uploadVoice(blob), computePeaks(blob)]);
      await optimisticSend({
        type: 'voice',
        mediaUrl: uploaded.url,
        mediaMeta: {
          durationSec: uploaded.durationSec ? Math.round(uploaded.durationSec) : durationSec,
          sizeBytes: uploaded.sizeBytes,
          mimeType: blob.type,
          peaks,
        },
      });
      onClearReply();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Voice note upload failed');
    } finally {
      setSendingMedia(false);
    }
  };

  const cancelRecording = () => {
    discardRef.current = true;
    recorderRef.current?.stop();
  };

  /* ---------------- Flow AI: smart replies + @Flow ----------------
     Smart replies fetch ONLY when the user taps "Suggest replies" —
     message content is never sent to the AI automatically. */

  const loadSmartReplies = async () => {
    setLoadingReplies(true);
    try {
      const { replies } = await api.aiSmartReplies(conversationId);
      setSmartReplies(replies);
      if (replies.length === 0) toastError('Flow had no suggestions for this chat yet.');
    } catch (err) {
      toastError(flowErrorMessage(err, "Couldn't get Flow suggestions — try again."));
    } finally {
      setLoadingReplies(false);
    }
  };

  const sendSmartReply = async (reply: string) => {
    setSmartReplies(null);
    stopTyping();
    onClearReply();
    await optimisticSend({ type: 'text', body: reply });
  };

  const editSmartReply = (reply: string) => {
    handleChange(reply);
    setSmartReplies(null);
    requestAnimationFrame(() => textareaRef.current?.focus());
  };

  const showFlowHint =
    flowConfigured && /(^|\s)@[a-z]*$/i.test(text) && !/@flow\s/i.test(text);

  const insertFlowMention = () => {
    const next = text.replace(/@[a-z]*$/i, '@Flow ');
    handleChange(next);
    requestAnimationFrame(() => textareaRef.current?.focus());
  };

  const insertEmoji = (emoji: string) => {
    const el = textareaRef.current;
    if (!el) {
      handleChange(text + emoji);
      return;
    }
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? text.length;
    const next = text.slice(0, start) + emoji + text.slice(end);
    handleChange(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + emoji.length, start + emoji.length);
    });
  };

  return (
    <div className="relative px-3 pt-1 pb-3 sm:px-4 sm:pb-4">
      {panel && (
        <div className="pop-in absolute bottom-full left-3 z-20 mb-1 sm:left-4">
          {panel === 'emoji' ? (
            <EmojiPicker onPick={insertEmoji} />
          ) : (
            <GifPicker onPick={(gif) => void handleGif(gif)} />
          )}
        </div>
      )}
      {flowConfigured && !recording && (
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          {smartReplies === null ? (
            <button
              className="rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary ring-1 ring-primary/25 transition hover:bg-primary/15 disabled:opacity-60"
              onClick={() => void loadSmartReplies()}
              disabled={loadingReplies}
              title="Flow suggests replies — only reads the chat when you tap"
            >
              {loadingReplies ? '✨ Flow is thinking…' : '✨ Suggest replies'}
            </button>
          ) : (
            <>
              {smartReplies.map((reply) => (
                <span
                  key={reply}
                  className="pop-in flex items-center overflow-hidden rounded-full bg-base-100 shadow-sm ring-1 ring-primary/30"
                >
                  <button
                    className="px-3 py-1 text-sm transition hover:bg-primary/10"
                    onClick={() => void sendSmartReply(reply)}
                    title="Tap to send"
                  >
                    {reply}
                  </button>
                  <button
                    className="px-1.5 py-1 text-xs text-base-content/50 transition hover:text-primary"
                    onClick={() => editSmartReply(reply)}
                    title="Edit before sending"
                    aria-label={`Edit suggestion: ${reply}`}
                  >
                    ✎
                  </button>
                </span>
              ))}
              <button
                className="btn btn-ghost btn-xs"
                onClick={() => void loadSmartReplies()}
                disabled={loadingReplies}
                title="More suggestions"
              >
                ↻
              </button>
              <button
                className="btn btn-ghost btn-xs"
                onClick={() => setSmartReplies(null)}
                aria-label="Dismiss suggestions"
              >
                ✕
              </button>
            </>
          )}
        </div>
      )}
      {showFlowHint && (
        <button
          className="pop-in mb-2 flex items-center gap-2 rounded-full bg-base-100 py-1.5 pr-4 pl-1.5 text-sm shadow-md ring-1 ring-primary/30 transition hover:ring-primary/50"
          onClick={insertFlowMention}
        >
          <span className="flow-gradient flex h-7 w-7 items-center justify-center rounded-full text-xs shadow-sm shadow-indigo-500/30">
            ✨
          </span>
          <span className="font-semibold">Flow</span>
          <span className="text-base-content/55">Ask the AI assistant</span>
        </button>
      )}
      {replyTo && (
        <div className="pop-in mb-2 flex items-center gap-2 rounded-3xl bg-base-100/90 px-4 py-2.5 text-sm shadow-md ring-1 ring-base-300/60 backdrop-blur">
          <span className="flow-gradient h-8 w-1 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1">
            <div className="font-semibold">Replying to {replyToSenderName ?? 'message'}</div>
            <div className="truncate text-base-content/60">
              {replyTo.type === 'image'
                ? '📷 Photo'
                : replyTo.type === 'voice'
                  ? '🎤 Voice message'
                  : replyTo.type === 'gif'
                    ? 'GIF'
                    : replyTo.body}
            </div>
          </div>
          <button
            className="btn btn-ghost btn-circle btn-xs"
            onClick={onClearReply}
            aria-label="Cancel reply"
          >
            ✕
          </button>
        </div>
      )}
      {error && (
        <div className="mb-2 rounded-2xl bg-error/10 px-4 py-2 text-sm font-medium text-error ring-1 ring-error/20">
          {error}
        </div>
      )}

      {recording ? (
        <div className="pop-in flex items-center gap-3 rounded-full bg-base-100 py-2 pr-2 pl-5 shadow-lg ring-1 ring-error/30">
          <span className="relative flex h-3 w-3 shrink-0">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-error opacity-75" />
            <span className="relative inline-flex h-3 w-3 rounded-full bg-error" />
          </span>
          <span className="font-mono font-semibold tabular-nums">
            {Math.floor(recordSeconds / 60)}:{String(recordSeconds % 60).padStart(2, '0')}
          </span>
          <span className="flex-1 truncate text-sm text-base-content/55">
            Recording voice note…
          </span>
          <button className="btn btn-ghost btn-sm" onClick={cancelRecording}>
            Cancel
          </button>
          <button
            className="flow-gradient flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white shadow-md shadow-indigo-500/30 transition-transform hover:scale-105 active:scale-95"
            onClick={() => recorderRef.current?.stop()}
            title="Send voice note"
          >
            ➤
          </button>
        </div>
      ) : (
        <div className="flex items-end gap-0.5 rounded-[1.75rem] bg-base-100 p-1.5 shadow-lg shadow-indigo-950/8 ring-1 ring-base-300/60 transition focus-within:ring-primary/40">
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
            className={`btn btn-ghost btn-circle btn-sm mb-0.5 shrink-0 text-lg ${
              panel === 'emoji' ? 'bg-primary/12' : ''
            }`}
            onClick={() => setPanel(panel === 'emoji' ? null : 'emoji')}
            title="Emoji"
          >
            😀
          </button>
          <button
            className="btn btn-ghost btn-circle btn-sm mb-0.5 shrink-0"
            onClick={() => fileInputRef.current?.click()}
            disabled={sendingMedia}
            title="Send a photo"
          >
            {sendingMedia ? <span className="loading loading-spinner loading-sm" /> : '📷'}
          </button>
          {gifConfigured && (
            <button
              className={`btn btn-ghost btn-circle btn-sm mb-0.5 shrink-0 text-[11px] font-extrabold tracking-wide ${
                panel === 'gif' ? 'bg-primary/12 text-primary' : ''
              }`}
              onClick={() => setPanel(panel === 'gif' ? null : 'gif')}
              title="Send a GIF"
            >
              GIF
            </button>
          )}
          <textarea
            ref={textareaRef}
            className="max-h-32 min-w-0 flex-1 resize-none bg-transparent px-2 py-2 text-[0.95rem] leading-relaxed outline-none placeholder:text-base-content/40"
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
          {text.trim() ? (
            <button
              className="flow-gradient mb-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white shadow-md shadow-indigo-500/30 transition-transform hover:scale-105 active:scale-90"
              onClick={handleSend}
              title="Send"
              aria-label="Send message"
            >
              ➤
            </button>
          ) : (
            <button
              className="btn btn-ghost btn-circle mb-0.5 h-10 w-10 shrink-0 text-lg transition-transform hover:scale-105 active:scale-90 disabled:opacity-50"
              onClick={() => void startRecording()}
              disabled={sendingMedia}
              title="Record a voice note"
              aria-label="Record a voice note"
            >
              🎤
            </button>
          )}
        </div>
      )}
    </div>
  );
}
