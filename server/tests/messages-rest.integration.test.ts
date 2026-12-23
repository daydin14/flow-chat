import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Types } from 'mongoose';
import { TOKEN } from './fakeAuth.js';
import {
  api,
  clearAllData,
  clearChatData,
  startTestServer,
  syncUser,
  type SyncedUser,
  type TestServer,
} from './helpers.js';

vi.mock('../src/lib/firebaseAdmin.js', async () => {
  const { fakeVerifyIdToken } = await import('./fakeAuth.js');
  return { verifyIdToken: fakeVerifyIdToken };
});

const ctx: TestServer = await startTestServer();
const base = ctx.baseUrl;

// Seeding goes through the real Mongoose models so history/search/pin/star
// list endpoints can be exercised with controlled timestamps. Live send
// paths are covered by the socket suite.
const { Message } = await import('../src/models/Message.js');

let alice: SyncedUser;
let bob: SyncedUser;
let carol: SyncedUser;
let convId: string;

const oid = (v: string) => new Types.ObjectId(v);
const T0 = new Date('2026-12-23T12:00:00.000Z').getTime();

async function seedMessage(
  sender: SyncedUser,
  body: string,
  offsetSec: number,
  extra: Record<string, unknown> = {},
) {
  return Message.create({
    conversationId: oid(convId),
    senderId: oid(sender.id),
    type: 'text',
    body,
    sentAt: new Date(T0 + offsetSec * 1000),
    ...extra,
  });
}

beforeAll(async () => {
  await clearAllData();
  alice = await syncUser(base, TOKEN.a);
  bob = await syncUser(base, TOKEN.b);
  carol = await syncUser(base, TOKEN.c);
});

beforeEach(async () => {
  await clearChatData();
  const res = await api(base, TOKEN.a)
    .post('/api/conversations')
    .send({ type: 'direct', otherUserId: bob.id });
  convId = res.body.conversation.id;
});

afterAll(async () => {
  await ctx.close();
});

describe('message history pagination', () => {
  it('pages newest-first via cursor, each page oldest→newest, no dupes/gaps', async () => {
    for (let i = 1; i <= 7; i++) {
      await seedMessage(i % 2 ? alice : bob, `msg ${i}`, i);
    }

    const page1 = await api(base, TOKEN.a).get(`/api/conversations/${convId}/messages?limit=3`);
    expect(page1.status).toBe(200);
    expect(page1.body.messages.map((m: { body: string }) => m.body)).toEqual([
      'msg 5',
      'msg 6',
      'msg 7',
    ]);
    expect(page1.body.nextCursor).toBeTruthy();

    const page2 = await api(base, TOKEN.a).get(
      `/api/conversations/${convId}/messages?limit=3&cursor=${encodeURIComponent(page1.body.nextCursor)}`,
    );
    expect(page2.body.messages.map((m: { body: string }) => m.body)).toEqual([
      'msg 2',
      'msg 3',
      'msg 4',
    ]);

    const page3 = await api(base, TOKEN.a).get(
      `/api/conversations/${convId}/messages?limit=3&cursor=${encodeURIComponent(page2.body.nextCursor)}`,
    );
    expect(page3.body.messages.map((m: { body: string }) => m.body)).toEqual(['msg 1']);
    expect(page3.body.nextCursor).toBeNull();
  });

  it('rejects an invalid cursor with 400 and clamps limit via validation', async () => {
    const bad = await api(base, TOKEN.a).get(
      `/api/conversations/${convId}/messages?cursor=not-a-date`,
    );
    expect(bad.status).toBe(400);
    const badLimit = await api(base, TOKEN.a).get(`/api/conversations/${convId}/messages?limit=0`);
    expect(badLimit.status).toBe(400);
  });

  it('deleted messages serialize with body/media nulled', async () => {
    await seedMessage(alice, 'secret', 1, { deletedAt: new Date() });
    const res = await api(base, TOKEN.b).get(`/api/conversations/${convId}/messages`);
    expect(res.body.messages).toHaveLength(1);
    expect(res.body.messages[0].body).toBeNull();
    expect(res.body.messages[0].deletedAt).toBeTruthy();
  });
});

describe('message search', () => {
  it('literal case-insensitive match; regex chars are escaped', async () => {
    await seedMessage(alice, 'Lunch at 1.30pm?', 1);
    await seedMessage(bob, 'lunch sounds great', 2);
    await seedMessage(alice, 'price is 1x30 dollars', 3);
    await seedMessage(bob, 'dinner instead', 4);

    const lunch = await api(base, TOKEN.a).get(
      `/api/conversations/${convId}/messages/search?q=LUNCH`,
    );
    expect(lunch.status).toBe(200);
    // Newest first.
    expect(lunch.body.messages.map((m: { body: string }) => m.body)).toEqual([
      'lunch sounds great',
      'Lunch at 1.30pm?',
    ]);

    // "1.30" must match literally, not as regex "1<any>30".
    const literal = await api(base, TOKEN.a).get(
      `/api/conversations/${convId}/messages/search?q=${encodeURIComponent('1.30')}`,
    );
    expect(literal.body.messages.map((m: { body: string }) => m.body)).toEqual([
      'Lunch at 1.30pm?',
    ]);
  });

  it('excludes deleted and system messages', async () => {
    await seedMessage(alice, 'findme deleted', 1, { deletedAt: new Date() });
    await seedMessage(alice, 'findme system', 2, { type: 'system' });
    await seedMessage(alice, 'findme alive', 3);

    const res = await api(base, TOKEN.a).get(
      `/api/conversations/${convId}/messages/search?q=findme`,
    );
    expect(res.body.messages.map((m: { body: string }) => m.body)).toEqual(['findme alive']);
  });
});

describe('pinned and starred lists', () => {
  it('pinned list returns pinned, non-deleted, newest pin first', async () => {
    await seedMessage(alice, 'pin one', 1, {
      pinnedAt: new Date(T0 + 10_000),
      pinnedBy: oid(alice.id),
    });
    await seedMessage(bob, 'pin two', 2, {
      pinnedAt: new Date(T0 + 20_000),
      pinnedBy: oid(bob.id),
    });
    await seedMessage(alice, 'pin deleted', 3, {
      pinnedAt: new Date(T0 + 30_000),
      pinnedBy: oid(alice.id),
      deletedAt: new Date(),
    });
    await seedMessage(alice, 'not pinned', 4);

    const res = await api(base, TOKEN.b).get(`/api/conversations/${convId}/pinned`);
    expect(res.status).toBe(200);
    expect(res.body.messages.map((m: { body: string }) => m.body)).toEqual([
      'pin two',
      'pin one',
    ]);
  });

  it('starred list is private: my stars never appear in your list', async () => {
    await seedMessage(alice, 'alice starred this', 1, { starredBy: [oid(alice.id)] });
    await seedMessage(bob, 'bob starred this', 2, { starredBy: [oid(bob.id)] });
    await seedMessage(alice, 'both starred', 3, {
      starredBy: [oid(alice.id), oid(bob.id)],
    });

    const mine = await api(base, TOKEN.a).get('/api/messages/starred');
    expect(mine.body.messages.map((m: { body: string }) => m.body)).toEqual([
      'both starred',
      'alice starred this',
    ]);
    expect(mine.body.messages.every((m: { starredByMe?: boolean }) => m.starredByMe)).toBe(true);

    const theirs = await api(base, TOKEN.b).get('/api/messages/starred');
    expect(theirs.body.messages.map((m: { body: string }) => m.body)).toEqual([
      'both starred',
      'bob starred this',
    ]);

    const carols = await api(base, TOKEN.c).get('/api/messages/starred');
    expect(carols.body.messages).toEqual([]);
  });

  it('history DTO carries viewer star state only', async () => {
    await seedMessage(alice, 'starred by alice', 1, { starredBy: [oid(alice.id)] });
    const asAlice = await api(base, TOKEN.a).get(`/api/conversations/${convId}/messages`);
    expect(asAlice.body.messages[0].starredByMe).toBe(true);
    const asBob = await api(base, TOKEN.b).get(`/api/conversations/${convId}/messages`);
    expect(asBob.body.messages[0].starredByMe).toBe(false);
  });
});

describe('unread counts', () => {
  it('counts others unread, ignores own, deleted, and system messages', async () => {
    await seedMessage(bob, 'unread 1', 1);
    await seedMessage(bob, 'unread 2', 2);
    await seedMessage(alice, 'my own', 3);
    await seedMessage(bob, 'deleted unread', 4, { deletedAt: new Date() });
    await seedMessage(bob, 'Bob joined', 5, { type: 'system' });
    await seedMessage(bob, 'already read', 6, {
      readBy: [{ userId: oid(alice.id), readAt: new Date() }],
    });

    const list = await api(base, TOKEN.a).get('/api/conversations');
    const conv = list.body.conversations.find((c: { id: string }) => c.id === convId);
    expect(conv.unreadCount).toBe(2);
  });

  it('mark-read via REST clears unread and reports updated count', async () => {
    const m1 = await seedMessage(bob, 'one', 1);
    await seedMessage(bob, 'two', 2);

    const partial = await api(base, TOKEN.a)
      .post(`/api/conversations/${convId}/read`)
      .send({ messageId: String(m1._id) });
    expect(partial.status).toBe(200);
    expect(partial.body.updated).toBe(1);

    const rest = await api(base, TOKEN.a).post(`/api/conversations/${convId}/read`).send({});
    expect(rest.body.updated).toBe(1);

    const again = await api(base, TOKEN.a).post(`/api/conversations/${convId}/read`).send({});
    expect(again.body.updated).toBe(0);

    const list = await api(base, TOKEN.a).get('/api/conversations');
    expect(list.body.conversations[0].unreadCount).toBe(0);
  });
});

describe('graceful degradation (optional integrations unset)', () => {
  it('uploads/sign returns clean 503 without Cloudinary', async () => {
    const res = await api(base, TOKEN.a).post('/api/uploads/sign').send({});
    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/not configured/i);

    const voice = await api(base, TOKEN.a)
      .post('/api/uploads/sign')
      .send({ resourceType: 'video' });
    expect(voice.status).toBe(503);
  });

  it('gifs endpoints return configured:false without Tenor key', async () => {
    const search = await api(base, TOKEN.a).get('/api/gifs/search?q=cats');
    expect(search.status).toBe(200);
    expect(search.body).toEqual({ configured: false, results: [] });

    const featured = await api(base, TOKEN.a).get('/api/gifs/featured');
    expect(featured.body).toEqual({ configured: false, results: [] });
  });

  it('push endpoints report not-configured and subscribe fails cleanly', async () => {
    const key = await api(base, TOKEN.a).get('/api/push/vapid-public-key');
    expect(key.status).toBe(200);
    expect(key.body).toEqual({ configured: false, publicKey: null });

    const sub = await api(base, TOKEN.a)
      .post('/api/push/subscribe')
      .send({
        endpoint: 'https://push.example.com/sub/123',
        keys: { p256dh: 'abc', auth: 'def' },
      });
    expect(sub.status).toBe(503);
    expect(sub.body.error).toMatch(/not configured/i);

    const unsub = await api(base, TOKEN.a)
      .delete('/api/push/subscribe')
      .send({ endpoint: 'https://push.example.com/sub/123' });
    expect(unsub.status).toBe(200);
    expect(unsub.body).toEqual({ ok: true });
  });
});

describe('link preview SSRF protection', () => {
  const blocked = [
    'http://localhost/admin',
    'http://localhost:4000/api/health',
    'http://127.0.0.1/admin',
    'http://127.0.0.1:27017/',
    'http://[::1]/admin',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.5/internal',
    'http://192.168.1.1/router',
    'http://172.16.0.9/internal',
    'http://100.64.0.1/cgnat',
    'http://[::ffff:127.0.0.1]/admin',
    'http://service.local/internal',
    'http://metadata.internal/',
    'file:///etc/passwd',
    'data:text/html;base64,SGVsbG8=',
    'ftp://example.com/file',
    'gopher://example.com/',
    'https://user:pass@example.com/',
    'not a url',
  ];

  it.each(blocked)('rejects %s with 422', async (url) => {
    const res = await api(base, TOKEN.a).get(
      `/api/link-preview?url=${encodeURIComponent(url)}`,
    );
    expect(res.status).toBe(422);
    expect(res.body.error).toBeTruthy();
    expect(res.body.preview).toBeUndefined();
  });

  it('requires auth', async () => {
    const res = await api(base).get('/api/link-preview?url=https://example.com');
    expect(res.status).toBe(401);
  });
});

