import { describe, expect, it } from 'vitest';
import { mergeAckMessage, mergeIncomingMessage } from './messageMerge';
import type { ClientMessage, MessageDTO } from '../types';

const ME = 'user-me';
const OTHER = 'user-other';

function serverMessage(overrides: Partial<MessageDTO> = {}): MessageDTO {
  return {
    id: 'server-1',
    conversationId: 'conv-1',
    senderId: ME,
    type: 'text',
    body: 'hello',
    mediaUrl: null,
    mediaMeta: null,
    replyToId: null,
    reactions: [],
    readBy: [],
    deliveredTo: [],
    editedAt: null,
    deletedAt: null,
    pinnedAt: null,
    pinnedBy: null,
    sentAt: '2026-12-23T14:00:00.000Z',
    ...overrides,
  };
}

function tempMessage(overrides: Partial<ClientMessage> = {}): ClientMessage {
  return {
    ...serverMessage({ id: 'temp-1' }),
    clientTempId: 'temp-1',
    status: 'sending',
    ...overrides,
  };
}

describe('mergeIncomingMessage (broadcast path)', () => {
  it('replaces my pending temp instead of duplicating it', () => {
    const result = mergeIncomingMessage([tempMessage()], serverMessage(), ME);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('server-1');
    expect(result[0].status).toBeUndefined();
  });

  it('appends a message from someone else', () => {
    const incoming = serverMessage({ id: 'server-2', senderId: OTHER, body: 'hi' });
    const result = mergeIncomingMessage([tempMessage()], incoming, ME);
    expect(result.map((m) => m.id)).toEqual(['temp-1', 'server-2']);
  });

  it('does not match a temp with different body', () => {
    const incoming = serverMessage({ body: 'different' });
    const result = mergeIncomingMessage([tempMessage()], incoming, ME);
    expect(result).toHaveLength(2);
  });

  it('matches only the first of two identical pending sends (FIFO)', () => {
    const temps = [tempMessage(), tempMessage({ id: 'temp-2', clientTempId: 'temp-2' })];
    const first = mergeIncomingMessage(temps, serverMessage(), ME);
    expect(first.map((m) => m.id)).toEqual(['server-1', 'temp-2']);
    const second = mergeIncomingMessage(first, serverMessage({ id: 'server-2' }), ME);
    expect(second.map((m) => m.id)).toEqual(['server-1', 'server-2']);
  });

  it('ignores a broadcast already present by id', () => {
    const existing = [serverMessage()];
    expect(mergeIncomingMessage(existing, serverMessage(), ME)).toBe(existing);
  });

  it('does not match a failed temp', () => {
    const failed = tempMessage({ status: 'failed' });
    const result = mergeIncomingMessage([failed], serverMessage(), ME);
    expect(result).toHaveLength(2);
  });
});

describe('mergeAckMessage (ack path)', () => {
  it('replaces the temp in place when ack arrives first', () => {
    const result = mergeAckMessage([tempMessage()], 'temp-1', serverMessage());
    expect(result.map((m) => m.id)).toEqual(['server-1']);
  });

  it('is a no-op when broadcast already replaced the temp', () => {
    const existing = [serverMessage()];
    expect(mergeAckMessage(existing, 'temp-1', serverMessage())).toBe(existing);
  });

  it('removes a surviving temp if the server copy is already present', () => {
    const existing = [tempMessage(), serverMessage()];
    const result = mergeAckMessage(existing, 'temp-1', serverMessage());
    expect(result.map((m) => m.id)).toEqual(['server-1']);
  });

  it('appends when the temp is gone (e.g. list was refetched)', () => {
    const result = mergeAckMessage([], 'temp-1', serverMessage());
    expect(result.map((m) => m.id)).toEqual(['server-1']);
  });
});

describe('broadcast + ack race, both orders', () => {
  it('broadcast first, then ack: one bubble', () => {
    let list = mergeIncomingMessage([tempMessage()], serverMessage(), ME);
    list = mergeAckMessage(list, 'temp-1', serverMessage());
    expect(list).toHaveLength(1);
  });

  it('ack first, then broadcast: one bubble', () => {
    let list = mergeAckMessage([tempMessage()], 'temp-1', serverMessage());
    list = mergeIncomingMessage(list, serverMessage(), ME);
    expect(list).toHaveLength(1);
  });
});
