import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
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

let alice: SyncedUser;
let bob: SyncedUser;
let carol: SyncedUser;

beforeAll(async () => {
  await clearAllData();
  alice = await syncUser(base, TOKEN.a);
  bob = await syncUser(base, TOKEN.b);
  carol = await syncUser(base, TOKEN.c);
});

beforeEach(async () => {
  await clearChatData();
});

afterAll(async () => {
  await ctx.close();
});

describe('auth', () => {
  it('health is public and reports db connected', async () => {
    const res = await api(base).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, db: 'connected' });
  });

  it('protected routes reject missing token with 401', async () => {
    for (const path of ['/api/users/me', '/api/conversations', '/api/messages/starred']) {
      const res = await api(base).get(path);
      expect(res.status, path).toBe(401);
    }
    const res = await api(base).post('/api/auth/sync').send({});
    expect(res.status).toBe(401);
  });

  it('protected routes reject an invalid token with 401', async () => {
    const res = await api(base, 'not-a-real-token').get('/api/users/me');
    expect(res.status).toBe(401);
  });

  it('sync creates a profile, then updates it on re-sync with new fields', async () => {
    // Dave has not synced yet in this file.
    const created = await syncUser(base, TOKEN.d);
    expect(created.displayName).toBe('Dave');
    expect(created.email).toBe('dave@test.dev');

    const updated = await syncUser(base, TOKEN.d, {
      displayName: 'Dave A.',
      avatarUrl: 'https://example.com/dave.png',
    });
    expect(updated.id).toBe(created.id);
    expect(updated.displayName).toBe('Dave A.');
    expect(updated.avatarUrl).toBe('https://example.com/dave.png');

    // A bare re-sync must not clobber the stored profile with token defaults.
    const again = await syncUser(base, TOKEN.d);
    expect(again.id).toBe(created.id);
    expect(again.displayName).toBe('Dave A.');
  });

  it('unsynced user gets 409 on synced-only routes', async () => {
    // Fresh identity: wipe users, then call a synced-only route as Alice
    // before she re-syncs. Restore the shared users afterwards.
    await clearAllData();
    const res = await api(base, TOKEN.a).get('/api/users/me');
    expect(res.status).toBe(409);
    alice = await syncUser(base, TOKEN.a);
    bob = await syncUser(base, TOKEN.b);
    carol = await syncUser(base, TOKEN.c);
  });

  it('profile GET and PATCH round-trip', async () => {
    const before = await api(base, TOKEN.a).get('/api/users/me');
    expect(before.status).toBe(200);
    expect(before.body.user.id).toBe(alice.id);

    const patched = await api(base, TOKEN.a)
      .patch('/api/users/me')
      .send({ displayName: 'Alice Cooper', about: 'hello there' });
    expect(patched.status).toBe(200);
    expect(patched.body.user.displayName).toBe('Alice Cooper');
    expect(patched.body.user.about).toBe('hello there');

    // Restore for other tests.
    await api(base, TOKEN.a).patch('/api/users/me').send({ displayName: 'Alice', about: null });
  });

  it('user search finds others, excludes self, escapes regex chars', async () => {
    const res = await api(base, TOKEN.a).get('/api/users/search?q=bob');
    expect(res.status).toBe(200);
    expect(res.body.users.map((u: SyncedUser) => u.id)).toEqual([bob.id]);

    const self = await api(base, TOKEN.a).get('/api/users/search?q=alice');
    expect(self.body.users).toEqual([]);

    const regex = await api(base, TOKEN.a).get('/api/users/search?q=.*');
    expect(regex.status).toBe(200);
    expect(regex.body.users).toEqual([]);
  });
});

describe('conversations REST', () => {
  it('creates a direct conversation idempotently (both directions)', async () => {
    const first = await api(base, TOKEN.a)
      .post('/api/conversations')
      .send({ type: 'direct', otherUserId: bob.id });
    expect(first.status).toBe(201);
    expect(first.body.conversation.type).toBe('direct');
    expect(first.body.conversation.participants).toHaveLength(2);

    const second = await api(base, TOKEN.a)
      .post('/api/conversations')
      .send({ type: 'direct', otherUserId: bob.id });
    expect(second.body.conversation.id).toBe(first.body.conversation.id);

    const reverse = await api(base, TOKEN.b)
      .post('/api/conversations')
      .send({ type: 'direct', otherUserId: alice.id });
    expect(reverse.body.conversation.id).toBe(first.body.conversation.id);
  });

  it('rejects direct chat with self (400), unknown user (404), malformed id (404)', async () => {
    const self = await api(base, TOKEN.a)
      .post('/api/conversations')
      .send({ type: 'direct', otherUserId: alice.id });
    expect(self.status).toBe(400);

    const unknown = await api(base, TOKEN.a)
      .post('/api/conversations')
      .send({ type: 'direct', otherUserId: '64b64c2f4f1a2b3c4d5e6f70' });
    expect(unknown.status).toBe(404);

    const malformed = await api(base, TOKEN.a)
      .post('/api/conversations')
      .send({ type: 'direct', otherUserId: 'not-an-object-id' });
    expect(malformed.status).toBe(404);
  });

  it('creates a group; validates members', async () => {
    const res = await api(base, TOKEN.a)
      .post('/api/conversations')
      .send({ type: 'group', name: 'Crew', participantIds: [bob.id, carol.id] });
    expect(res.status).toBe(201);
    expect(res.body.conversation.type).toBe('group');
    expect(res.body.conversation.name).toBe('Crew');
    expect(res.body.conversation.participants).toHaveLength(3);
    expect(res.body.conversation.createdBy).toBe(alice.id);

    const badMember = await api(base, TOKEN.a)
      .post('/api/conversations')
      .send({ type: 'group', name: 'Nope', participantIds: ['not-an-object-id'] });
    expect(badMember.status).toBe(404);

    const unknownMember = await api(base, TOKEN.a)
      .post('/api/conversations')
      .send({ type: 'group', name: 'Nope', participantIds: ['64b64c2f4f1a2b3c4d5e6f70'] });
    expect(unknownMember.status).toBe(404);
  });

  it('lists only my conversations, newest activity first, with unread counts', async () => {
    const direct = await api(base, TOKEN.a)
      .post('/api/conversations')
      .send({ type: 'direct', otherUserId: bob.id });
    const group = await api(base, TOKEN.a)
      .post('/api/conversations')
      .send({ type: 'group', name: 'Crew', participantIds: [bob.id, carol.id] });
    // A conversation Alice is not in must not appear for her.
    await api(base, TOKEN.b)
      .post('/api/conversations')
      .send({ type: 'direct', otherUserId: carol.id });

    const list = await api(base, TOKEN.a).get('/api/conversations');
    expect(list.status).toBe(200);
    const ids = list.body.conversations.map((c: { id: string }) => c.id);
    expect(ids).toEqual([group.body.conversation.id, direct.body.conversation.id]);
    for (const c of list.body.conversations) expect(c.unreadCount).toBe(0);
  });

  it('non-participant gets 403 on messages, read, pinned, search; unknown id 404', async () => {
    const direct = await api(base, TOKEN.a)
      .post('/api/conversations')
      .send({ type: 'direct', otherUserId: bob.id });
    const id = direct.body.conversation.id;

    expect((await api(base, TOKEN.c).get(`/api/conversations/${id}/messages`)).status).toBe(403);
    expect(
      (await api(base, TOKEN.c).post(`/api/conversations/${id}/read`).send({})).status,
    ).toBe(403);
    expect((await api(base, TOKEN.c).get(`/api/conversations/${id}/pinned`)).status).toBe(403);
    expect(
      (await api(base, TOKEN.c).get(`/api/conversations/${id}/messages/search?q=hi`)).status,
    ).toBe(403);

    const missing = '64b64c2f4f1a2b3c4d5e6f70';
    expect((await api(base, TOKEN.a).get(`/api/conversations/${missing}/messages`)).status).toBe(
      404,
    );
    expect((await api(base, TOKEN.a).get('/api/conversations/garbage/messages')).status).toBe(404);
  });
});

describe('validation', () => {
  it('malformed bodies get 400, not 500', async () => {
    const cases: [string, string, unknown][] = [
      ['post', '/api/conversations', { type: 'direct' }],
      ['post', '/api/conversations', { type: 'group', name: '', participantIds: [] }],
      ['post', '/api/conversations', { type: 'carrier-pigeon' }],
      ['post', '/api/conversations', 'a string'],
      ['patch', '/api/users/me', { displayName: '' }],
      ['patch', '/api/users/me', { avatarUrl: 'not a url' }],
      ['post', '/api/uploads/sign', { resourceType: 'executable' }],
    ];
    for (const [method, path, body] of cases) {
      const res = await api(base, TOKEN.a)[method as 'post'](path).send(body as object);
      expect(res.status, `${method} ${path} ${JSON.stringify(body)}`).toBe(400);
    }
  });

  it('syntactically invalid JSON gets 400, not 500', async () => {
    const res = await api(base, TOKEN.a)
      .post('/api/conversations')
      .set('Content-Type', 'application/json')
      .send('{"type": ');
    expect(res.status).toBe(400);
  });

  it('unknown route gets 404 JSON', async () => {
    const res = await api(base, TOKEN.a).get('/api/definitely-not-a-route');
    expect(res.status).toBe(404);
    expect(res.body.error).toBeTruthy();
  });
});
