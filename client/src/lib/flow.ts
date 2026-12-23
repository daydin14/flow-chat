import { useEffect, useState } from 'react';
import { api } from './api';

/**
 * Flow AI feature detection (Phase 3). The server reports whether a Gemini
 * key is configured; when it isn't, all Flow UI hides itself — same pattern
 * as the GIF button with Tenor. Result is cached for the session.
 */
let statusPromise: Promise<boolean> | null = null;

export function fetchFlowConfigured(): Promise<boolean> {
  if (!statusPromise) {
    statusPromise = api
      .aiStatus()
      .then((data) => data.configured)
      .catch(() => false);
  }
  return statusPromise;
}

/** null while loading, then true/false. */
export function useFlowConfigured(): boolean | null {
  const [configured, setConfigured] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    void fetchFlowConfigured().then((value) => {
      if (!cancelled) setConfigured(value);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return configured;
}

/** Friendly error text for Flow failures (resting / not configured / other). */
export function flowErrorMessage(err: unknown, fallback: string): string {
  const message = err instanceof Error ? err.message : '';
  if (/resting|rate-limit|too many/i.test(message)) {
    return 'Flow is resting 😴 — try again in a moment.';
  }
  if (/not configured/i.test(message)) {
    return "Flow isn't set up on this server yet.";
  }
  return message || fallback;
}
