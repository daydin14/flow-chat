import { describe, expect, it } from 'vitest';
import {
  buildTranscript,
  extractFlowQuestion,
  mentionsFlow,
  parseActionItems,
  parseSmartReplies,
  parseTranslation,
  type TranscriptMessage,
} from './aiLogic.js';

const msg = (over: Partial<TranscriptMessage>): TranscriptMessage => ({
  senderName: 'Alice',
  type: 'text',
  body: 'hello',
  sentAt: new Date('2026-12-23T10:00:00Z'),
  ...over,
});
const NOW = new Date('2026-12-23T12:00:00Z');

describe('buildTranscript', () => {
  it('formats name, relative time, and body oldest to newest', () => {
    const transcript = buildTranscript(
      [
        msg({ body: 'first', sentAt: new Date('2026-12-23T11:00:00Z') }),
        msg({ senderName: 'Bob', body: 'second', sentAt: new Date('2026-12-23T11:59:30Z') }),
      ],
      NOW,
    );
    expect(transcript).toBe('Alice (1h ago): first\nBob (just now): second');
  });

  it('notes media placeholders and skips system/deleted/empty', () => {
    const transcript = buildTranscript(
      [
        msg({ type: 'image', body: null }),
        msg({ type: 'voice', body: null }),
        msg({ type: 'gif', body: null }),
        msg({ type: 'system', body: 'Alice added Bob' }),
        msg({ body: 'gone', deletedAt: new Date() }),
        msg({ body: '   ' }),
        msg({ body: 'kept' }),
      ],
      NOW,
    );
    expect(transcript).toContain('[photo]');
    expect(transcript).toContain('[voice message]');
    expect(transcript).toContain('[GIF]');
    expect(transcript).not.toContain('added Bob');
    expect(transcript).not.toContain('gone');
    expect(transcript).toContain('kept');
  });

  it('caps message count, keeping the most recent', () => {
    const messages = Array.from({ length: 150 }, (_, i) => msg({ body: `m${i}` }));
    const transcript = buildTranscript(messages, NOW);
    const lines = transcript.split('\n');
    expect(lines).toHaveLength(100);
    expect(lines[0]).toContain('m50');
    expect(lines[99]).toContain('m149');
  });

  it('caps total characters, dropping oldest lines first', () => {
    const messages = Array.from({ length: 50 }, (_, i) =>
      msg({ body: `message-${i}-${'x'.repeat(500)}` }),
    );
    const transcript = buildTranscript(messages, NOW, 100, 2_000);
    expect(transcript.length).toBeLessThanOrEqual(2_000);
    expect(transcript).toContain('message-49');
    expect(transcript).not.toContain('message-0-');
  });
});

describe('mentionsFlow / extractFlowQuestion', () => {
  it('detects explicit @Flow tokens', () => {
    expect(mentionsFlow('@Flow what did we decide?')).toBe(true);
    expect(mentionsFlow('hey @flow, summarize please')).toBe(true);
    expect(mentionsFlow('@FLOW')).toBe(true);
    expect(mentionsFlow('ask @Flow.')).toBe(true);
  });

  it('ignores lookalikes', () => {
    expect(mentionsFlow('email me at flow@example.com')).toBe(false);
    expect(mentionsFlow('@flower power')).toBe(false);
    expect(mentionsFlow('workflow is great')).toBe(false);
    expect(mentionsFlow('')).toBe(false);
    expect(mentionsFlow(null)).toBe(false);
    expect(mentionsFlow(undefined)).toBe(false);
  });

  it('strips the mention from the question', () => {
    expect(extractFlowQuestion('@Flow what did we decide?')).toBe('what did we decide?');
    expect(extractFlowQuestion('hey @flow, summarize please')).toBe('hey , summarize please');
    expect(extractFlowQuestion('@Flow')).toBe('');
  });
});

describe('parseSmartReplies', () => {
  it('parses a JSON array', () => {
    expect(parseSmartReplies('["Sounds good!", "Count me in", "What time?"]')).toEqual([
      'Sounds good!',
      'Count me in',
      'What time?',
    ]);
  });

  it('parses fenced JSON with surrounding prose', () => {
    expect(parseSmartReplies('Here you go:\n```json\n["Yes!", "Nope", "Maybe"]\n```')).toEqual([
      'Yes!',
      'Nope',
      'Maybe',
    ]);
  });

  it('falls back to line splitting with bullets/numbers/quotes', () => {
    expect(parseSmartReplies('- "Sounds good"\n2. Count me in\n• What time?')).toEqual([
      'Sounds good',
      'Count me in',
      'What time?',
    ]);
  });

  it('caps at 3 and drops empties', () => {
    expect(parseSmartReplies('["a", "", "b", "c", "d"]')).toEqual(['a', 'b', 'c']);
    expect(parseSmartReplies('')).toEqual([]);
  });
});

describe('parseActionItems', () => {
  it('parses JSON objects with owners', () => {
    expect(
      parseActionItems('[{"text":"Book the restaurant","owner":"Bob"},{"text":"Send photos","owner":null}]'),
    ).toEqual([
      { text: 'Book the restaurant', owner: 'Bob' },
      { text: 'Send photos', owner: null },
    ]);
  });

  it('parses JSON strings and empty array', () => {
    expect(parseActionItems('["Buy tickets"]')).toEqual([{ text: 'Buy tickets', owner: null }]);
    expect(parseActionItems('[]')).toEqual([]);
    expect(parseActionItems('None found.')).toEqual([]);
  });

  it('falls back to bullet lines with Owner: prefix', () => {
    expect(parseActionItems('- Bob: book the restaurant\n- Send the photos')).toEqual([
      { text: 'book the restaurant', owner: 'Bob' },
      { text: 'Send the photos', owner: null },
    ]);
  });
});

describe('parseTranslation', () => {
  it('parses JSON with source language', () => {
    expect(parseTranslation('{"translation":"Hello","sourceLanguage":"Spanish"}')).toEqual({
      translation: 'Hello',
      sourceLanguage: 'Spanish',
    });
  });

  it('falls back to plain text', () => {
    expect(parseTranslation('Hello there')).toEqual({
      translation: 'Hello there',
      sourceLanguage: null,
    });
  });
});
