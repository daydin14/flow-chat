import { describe, expect, it } from 'vitest';
import {
  applyPin,
  applyReadReceipt,
  applyStar,
  buildSearchFilter,
  canManageGroup,
  canRemoveMember,
  countUnread,
  directConversationKey,
  escapeRegExp,
  extractOgTags,
  isPrivateIp,
  messagePreview,
  receiptState,
  toggleReaction,
  validatePreviewUrl,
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

describe('message search filter', () => {
  it('escapes regex metacharacters so queries match literally', () => {
    expect(escapeRegExp('a.b*c?')).toBe('a\\.b\\*c\\?');
    const filter = buildSearchFilter('conv1', 'hello (world)');
    expect(filter.body).toEqual({ $regex: 'hello \\(world\\)', $options: 'i' });
  });

  it('excludes deleted and system messages, and applies the cursor', () => {
    const filter = buildSearchFilter('conv1', 'hi', '2026-12-22T00:00:00.000Z');
    expect(filter.deletedAt).toBeNull();
    expect(filter.type).toEqual({ $ne: 'system' });
    expect(filter.sentAt).toEqual({ $lt: new Date('2026-12-22T00:00:00.000Z') });
  });
});

describe('pin / star logic', () => {
  const at = new Date('2026-12-22T12:00:00Z');

  it('pins, is idempotent, and unpins', () => {
    const pinned = applyPin({ pinnedAt: null, pinnedBy: null }, 'alice', true, at);
    expect(pinned).toEqual({ pinnedAt: at, pinnedBy: 'alice' });
    const again = applyPin(pinned, 'bob', true, new Date());
    expect(again).toEqual(pinned); // original pin kept
    expect(applyPin(pinned, 'bob', false, at)).toEqual({ pinnedAt: null, pinnedBy: null });
  });

  it('refuses to pin a deleted message', () => {
    expect(() =>
      applyPin({ pinnedAt: null, pinnedBy: null, deletedAt: at }, 'alice', true, at),
    ).toThrow();
  });

  it('stars and unstars idempotently, per user', () => {
    expect(applyStar([], 'alice', true)).toEqual(['alice']);
    expect(applyStar(['alice'], 'alice', true)).toEqual(['alice']);
    expect(applyStar(['alice', 'bob'], 'alice', false)).toEqual(['bob']);
    expect(applyStar(['bob'], 'alice', false)).toEqual(['bob']);
  });
});

describe('group management permissions', () => {
  const group = { type: 'group' as const, createdBy: 'alice', participantIds: ['alice', 'bob', 'carol'] };

  it('only the admin can remove other members', () => {
    expect(canRemoveMember(group, 'alice', 'bob')).toBe(true);
    expect(canRemoveMember(group, 'bob', 'carol')).toBe(false);
    expect(canRemoveMember(group, 'bob', 'alice')).toBe(false);
  });

  it('anyone can leave, non-participants can do nothing', () => {
    expect(canRemoveMember(group, 'bob', 'bob')).toBe(true);
    expect(canRemoveMember(group, 'mallory', 'mallory')).toBe(false);
    expect(canRemoveMember(group, 'alice', 'mallory')).toBe(false);
  });

  it('direct chats cannot be managed', () => {
    const direct = { type: 'direct' as const, createdBy: 'alice', participantIds: ['alice', 'bob'] };
    expect(canManageGroup(direct, 'alice')).toBe(false);
    expect(canRemoveMember(direct, 'alice', 'bob')).toBe(false);
    expect(canManageGroup(group, 'bob')).toBe(true);
  });
});

describe('link preview SSRF validation', () => {
  it('accepts ordinary public URLs', () => {
    expect(validatePreviewUrl('https://example.com/page?x=1').hostname).toBe('example.com');
    expect(validatePreviewUrl('http://8.8.8.8/').hostname).toBe('8.8.8.8');
  });

  it('rejects non-http schemes, credentials, and local hosts', () => {
    expect(() => validatePreviewUrl('file:///etc/passwd')).toThrow();
    expect(() => validatePreviewUrl('gopher://example.com')).toThrow();
    expect(() => validatePreviewUrl('https://user:pass@example.com')).toThrow();
    expect(() => validatePreviewUrl('http://localhost:4000/admin')).toThrow();
    expect(() => validatePreviewUrl('http://printer.local/')).toThrow();
    expect(() => validatePreviewUrl('not a url')).toThrow();
  });

  it('rejects private / loopback / metadata IP literals', () => {
    for (const url of [
      'http://127.0.0.1/',
      'http://10.0.0.5/',
      'http://172.16.3.4/',
      'http://192.168.1.1/',
      'http://169.254.169.254/latest/meta-data/',
      'http://[::1]/',
      'http://[::ffff:127.0.0.1]/',
      'http://[fe80::1]/',
    ]) {
      expect(() => validatePreviewUrl(url), url).toThrow();
    }
  });

  it('isPrivateIp classifies ranges correctly', () => {
    expect(isPrivateIp('8.8.8.8')).toBe(false);
    expect(isPrivateIp('172.32.0.1')).toBe(false); // just outside 172.16/12
    expect(isPrivateIp('172.31.255.255')).toBe(true);
    expect(isPrivateIp('100.64.0.1')).toBe(true); // CGNAT
    expect(isPrivateIp('fd00::1')).toBe(true); // IPv6 unique-local
    expect(isPrivateIp('2606:4700:4700::1111')).toBe(false);
    expect(isPrivateIp('garbage')).toBe(true);
  });
});

describe('extractOgTags', () => {
  it('pulls OG tags regardless of attribute order and resolves relative images', () => {
    const html = `<html><head>
      <title>Fallback &amp; Title</title>
      <meta content="OG Title" property="og:title">
      <meta property="og:description" content="A description">
      <meta property="og:image" content="/img/cover.png">
      <meta property="og:site_name" content="Example">
    </head></html>`;
    expect(extractOgTags(html, 'https://example.com/post/1')).toEqual({
      title: 'OG Title',
      description: 'A description',
      imageUrl: 'https://example.com/img/cover.png',
      siteName: 'Example',
    });
  });

  it('falls back to <title> and description meta, nulls when absent', () => {
    const html = '<title>Just a title</title><meta name="description" content="Desc">';
    expect(extractOgTags(html, 'https://example.com/')).toEqual({
      title: 'Just a title',
      description: 'Desc',
      imageUrl: null,
      siteName: null,
    });
    expect(extractOgTags('<p>nothing</p>', 'https://example.com/').title).toBeNull();
  });
});
