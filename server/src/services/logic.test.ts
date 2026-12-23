import { describe, expect, it } from 'vitest';
import {
  applyReadReceipt,
  countUnread,
  directConversationKey,
  messagePreview,
  receiptState,
  toggleReaction,
  type ReadableMessage,
} from './logic.js';

const msg = (overrides: Partial<ReadableMessage> = {}): ReadableMessage => ({
  senderId: 'alice',
  readBy: [],
  deliveredTo: [],
  ...overrides,
});

describe('directConversationKey (direct-conversation uniqueness)', () => {
  it('is order-independent so A→B and B→A map to one conversation', () => {
    expect(directConversationKey('alice', 'bob')).toBe(directConversationKey('bob', 'alice'));
  });

  it('differs for different pairs', () => {
    expect(directConversationKey('alice', 'bob')).not.toBe(directConversationKey('alice', 'carol'));
  });

  it('rejects a direct conversation with yourself', () => {
    expect(() => directConversationKey('alice', 'alice')).toThrow();
  });
});

describe('countUnread', () => {
  it('counts only other people’s unread messages', () => {
    const messages = [
      msg({ senderId: 'bob' }),
      msg({ senderId: 'bob', readBy: [{ userId: 'alice', readAt: new Date() }] }),
      msg({ senderId: 'alice' }), // own message never counts
      msg({ senderId: 'carol' }),
    ];
    expect(countUnread(messages, 'alice')).toBe(2);
  });

  it('is zero when everything is read', () => {
    const messages = [msg({ senderId: 'bob', readBy: [{ userId: 'alice', readAt: new Date() }] })];
    expect(countUnread(messages, 'alice')).toBe(0);
  });
});

describe('read receipts', () => {
  it('applyReadReceipt adds a receipt once and is idempotent', () => {
    const at = new Date('2026-12-22T12:00:00Z');
    const once = applyReadReceipt(msg(), 'bob', at);
    expect(once).toEqual([{ userId: 'bob', readAt: at }]);
    const twice = applyReadReceipt(msg({ readBy: once }), 'bob', new Date());
    expect(twice).toEqual(once); // original timestamp kept, no duplicate
  });

  it('never adds a read receipt for the sender', () => {
    expect(applyReadReceipt(msg({ senderId: 'alice' }), 'alice', new Date())).toEqual([]);
  });

  it('receiptState progresses sent → delivered → read', () => {
    const others = ['bob'];
    expect(receiptState(msg(), others)).toBe('sent');
    expect(
      receiptState(msg({ deliveredTo: [{ userId: 'bob', deliveredAt: new Date() }] }), others),
    ).toBe('delivered');
    expect(
      receiptState(msg({ readBy: [{ userId: 'bob', readAt: new Date() }] }), others),
    ).toBe('read');
  });

  it('group read requires every other participant', () => {
    const others = ['bob', 'carol'];
    const partial = msg({ readBy: [{ userId: 'bob', readAt: new Date() }] });
    expect(receiptState(partial, others)).not.toBe('read');
    const full = msg({
      readBy: [
        { userId: 'bob', readAt: new Date() },
        { userId: 'carol', readAt: new Date() },
      ],
    });
    expect(receiptState(full, others)).toBe('read');
  });
});

describe('toggleReaction', () => {
  it('adds, replaces, and removes a user’s reaction', () => {
    let reactions = toggleReaction([], 'alice', '❤️');
    expect(reactions).toEqual([{ userId: 'alice', emoji: '❤️' }]);
    reactions = toggleReaction(reactions, 'alice', '😂');
    expect(reactions).toEqual([{ userId: 'alice', emoji: '😂' }]);
    reactions = toggleReaction(reactions, 'alice', '😂');
    expect(reactions).toEqual([]);
  });

  it('does not disturb other users’ reactions', () => {
    const reactions = toggleReaction([{ userId: 'bob', emoji: '👍' }], 'alice', '❤️');
    expect(reactions).toHaveLength(2);
  });
});

describe('messagePreview', () => {
  it('labels media and truncates long text', () => {
    expect(messagePreview('image', null)).toBe('📷 Photo');
    expect(messagePreview('image', 'look at this')).toBe('📷 look at this');
    expect(messagePreview('text', 'x'.repeat(200)).length).toBeLessThanOrEqual(120);
  });
});
