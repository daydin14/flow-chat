import { useState } from 'react';
import { api } from '../lib/api';
import { flowErrorMessage } from '../lib/flow';
import { toastError } from '../stores/toastStore';
import type { FlowActionItem } from '../types';

type FlowTab = 'summary' | 'actions' | 'ask';

interface FlowPanelProps {
  conversationId: string;
  onClose: () => void;
}

/**
 * Flow AI panel (Phase 3): catch-up summary, action items, and ask-anything.
 * Nothing runs until the user presses a button — message content is sent to
 * the AI only on explicit action, and the panel says so.
 */
export function FlowPanel({ conversationId, onClose }: FlowPanelProps) {
  const [tab, setTab] = useState<FlowTab>('summary');
  const [loading, setLoading] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);
  const [items, setItems] = useState<FlowActionItem[] | null>(null);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const run = async (fn: () => Promise<void>) => {
    setLoading(true);
    setError(null);
    setCopied(false);
    try {
      await fn();
    } catch (err) {
      setError(flowErrorMessage(err, 'Flow hit a snag — try again.'));
    } finally {
      setLoading(false);
    }
  };

  const loadSummary = () =>
    run(async () => {
      const { summary: text } = await api.aiSummarize(conversationId);
      setSummary(text);
    });

  const loadActions = () =>
    run(async () => {
      const { items: found } = await api.aiActionItems(conversationId);
      setItems(found);
    });

  const ask = () => {
    const q = question.trim();
    if (!q) return;
    void run(async () => {
      const { answer: text } = await api.aiAsk(conversationId, q);
      setAnswer(text);
    });
  };

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      toastError("Couldn't copy — your browser blocked clipboard access.");
    }
  };

  const switchTab = (next: FlowTab) => {
    setTab(next);
    setError(null);
    setCopied(false);
  };

  const tabButton = (value: FlowTab, label: string) => (
    <button
      className={`rounded-full px-3 py-1 text-sm font-medium transition ${
        tab === value
          ? 'flow-gradient text-white shadow-sm shadow-indigo-500/30'
          : 'text-base-content/60 hover:bg-base-200 hover:text-base-content'
      }`}
      onClick={() => switchTab(value)}
    >
      {label}
    </button>
  );

  const shimmer = (
    <div className="animate-pulse space-y-2 py-1" aria-label="Flow is thinking">
      <div className="h-3.5 w-11/12 rounded-full bg-primary/15" />
      <div className="h-3.5 w-4/5 rounded-full bg-primary/15" />
      <div className="h-3.5 w-3/5 rounded-full bg-primary/15" />
      <p className="pt-1 text-xs text-base-content/50">✨ Flow is thinking…</p>
    </div>
  );

  return (
    <div className="glass pop-in mx-3 mt-2 rounded-3xl px-4 py-3 shadow-md ring-1 ring-primary/20">
      <div className="flex items-center gap-2">
        <span className="flow-gradient flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-sm shadow-md shadow-indigo-500/30">
          ✨
        </span>
        <span className="font-semibold">Flow</span>
        <div className="ml-1 flex gap-1">
          {tabButton('summary', 'Summarize')}
          {tabButton('actions', 'Action items')}
          {tabButton('ask', 'Ask')}
        </div>
        <button
          className="btn btn-ghost btn-circle btn-xs ml-auto"
          onClick={onClose}
          aria-label="Close Flow panel"
        >
          ✕
        </button>
      </div>

      <div className="mt-3">
        {error && (
          <div className="mb-2 rounded-2xl bg-error/10 px-3.5 py-2 text-sm font-medium text-error ring-1 ring-error/20">
            {error}
          </div>
        )}

        {tab === 'summary' && (
          <>
            {loading ? (
              shimmer
            ) : summary ? (
              <>
                <p className="text-sm leading-relaxed whitespace-pre-wrap">{summary}</p>
                <div className="mt-2 flex gap-1">
                  <button className="btn btn-ghost btn-xs" onClick={() => void copyText(summary)}>
                    {copied ? '✓ Copied' : 'Copy'}
                  </button>
                  <button className="btn btn-ghost btn-xs" onClick={() => void loadSummary()}>
                    ↻ Regenerate
                  </button>
                </div>
              </>
            ) : (
              <button className="btn btn-primary btn-sm" onClick={() => void loadSummary()}>
                ✨ Summarize what I missed
              </button>
            )}
          </>
        )}

        {tab === 'actions' && (
          <>
            {loading ? (
              shimmer
            ) : items ? (
              <>
                {items.length === 0 ? (
                  <p className="py-1 text-sm text-base-content/60">
                    No action items found in this conversation.
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {items.map((item, i) => (
                      <li key={i} className="flex items-start gap-2 text-sm">
                        <span className="mt-0.5 flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-md ring-1 ring-primary/40" />
                        <span>
                          {item.text}
                          {item.owner && (
                            <span className="ml-1.5 rounded-full bg-primary/12 px-2 py-0.5 text-xs font-semibold text-primary">
                              {item.owner}
                            </span>
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="mt-2 flex gap-1">
                  {items.length > 0 && (
                    <button
                      className="btn btn-ghost btn-xs"
                      onClick={() =>
                        void copyText(
                          items
                            .map((i) => `- ${i.text}${i.owner ? ` (${i.owner})` : ''}`)
                            .join('\n'),
                        )
                      }
                    >
                      {copied ? '✓ Copied' : 'Copy'}
                    </button>
                  )}
                  <button className="btn btn-ghost btn-xs" onClick={() => void loadActions()}>
                    ↻ Regenerate
                  </button>
                </div>
              </>
            ) : (
              <button className="btn btn-primary btn-sm" onClick={() => void loadActions()}>
                ✨ Extract action items
              </button>
            )}
          </>
        )}

        {tab === 'ask' && (
          <>
            <div className="flex gap-2">
              <input
                className="input input-sm min-w-0 flex-1 rounded-full"
                placeholder="Ask Flow about this chat…"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') ask();
                }}
              />
              <button
                className="btn btn-primary btn-sm shrink-0"
                onClick={ask}
                disabled={loading || !question.trim()}
              >
                Ask
              </button>
            </div>
            {loading ? (
              <div className="mt-3">{shimmer}</div>
            ) : answer ? (
              <>
                <p className="mt-3 text-sm leading-relaxed whitespace-pre-wrap">{answer}</p>
                <button
                  className="btn btn-ghost btn-xs mt-1"
                  onClick={() => void copyText(answer)}
                >
                  {copied ? '✓ Copied' : 'Copy'}
                </button>
              </>
            ) : (
              <p className="mt-2 text-xs text-base-content/50">
                Tip: you can also type <span className="font-semibold">@Flow</span> in the chat.
              </p>
            )}
          </>
        )}
      </div>

      <p className="mt-3 border-t border-base-300/50 pt-2 text-[11px] text-base-content/45">
        Flow only reads this conversation when you press a button or @mention it — never
        automatically.
      </p>
    </div>
  );
}
