import { useEffect, useState, type ReactNode } from 'react';
import { api } from '../lib/api';
import { formatListTime } from '../lib/format';
import type { MessageDTO } from '../types';

interface SearchPanelProps {
  conversationId: string;
  nameById: Map<string, string>;
  onJump: (message: MessageDTO) => void;
  onClose: () => void;
}

/** Highlights case-insensitive matches of `query` inside `text`. */
export function highlightMatches(text: string, query: string): ReactNode {
  const q = query.trim();
  if (!q) return text;
  const lower = text.toLowerCase();
  const needle = q.toLowerCase();
  const parts: ReactNode[] = [];
  let i = 0;
  let key = 0;
  for (;;) {
    const idx = lower.indexOf(needle, i);
    if (idx === -1) {
      parts.push(text.slice(i));
      break;
    }
    if (idx > i) parts.push(text.slice(i, idx));
    parts.push(
      <mark key={key++} className="rounded-md bg-primary/25 px-0.5 text-inherit">
        {text.slice(idx, idx + needle.length)}
      </mark>,
    );
    i = idx + needle.length;
  }
  return parts;
}

export function SearchPanel({ conversationId, nameById, onJump, onClose }: SearchPanelProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<MessageDTO[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      setNextCursor(null);
      setSearched(false);
      setError(false);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const data = await api.searchMessages(conversationId, q);
        if (cancelled) return;
        setResults(data.messages);
        setNextCursor(data.nextCursor);
        setSearched(true);
        setError(false);
      } catch {
        if (!cancelled) {
          setResults([]);
          setSearched(false);
          setError(true);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, conversationId]);

  const loadMore = async () => {
    if (!nextCursor) return;
    setLoading(true);
    try {
      const data = await api.searchMessages(conversationId, query.trim(), nextCursor);
      setResults((prev) => [...prev, ...data.messages]);
      setNextCursor(data.nextCursor);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="glass pop-in mx-3 mt-2 rounded-3xl px-4 py-3 shadow-md ring-1 ring-base-300/50">
      <div className="flex items-center gap-2">
        <input
          className="input input-sm flex-1 !rounded-full px-4"
          placeholder="Search messages in this conversation…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          autoFocus
        />
        <button className="btn btn-ghost btn-circle btn-sm" onClick={onClose} aria-label="Close search">
          ✕
        </button>
      </div>
      {loading && results.length === 0 && (
        <p className="py-2 text-sm opacity-60">Searching…</p>
      )}
      {error && !loading && (
        <p className="py-2 text-sm font-medium text-error">
          Search failed — the server may be waking up. Try again in a moment.
        </p>
      )}
      {searched && !loading && results.length === 0 && (
        <p className="py-2 text-sm opacity-60">No messages match “{query.trim()}”.</p>
      )}
      <div className="max-h-64 overflow-y-auto">
        {results.map((message) => (
          <button
            key={message.id}
            className="block w-full rounded-2xl px-3 py-2.5 text-left transition hover:bg-base-200/80"
            onClick={() => onJump(message)}
          >
            <div className="flex items-baseline justify-between gap-2 text-xs opacity-60">
              <span className="font-semibold">{nameById.get(message.senderId) ?? 'Unknown'}</span>
              <span>{formatListTime(message.sentAt)}</span>
            </div>
            <div className="truncate text-sm">
              {highlightMatches(message.body ?? '', query)}
            </div>
          </button>
        ))}
        {nextCursor && (
          <button className="btn btn-ghost btn-xs my-1" onClick={loadMore} disabled={loading}>
            More results
          </button>
        )}
      </div>
    </div>
  );
}
