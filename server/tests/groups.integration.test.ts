import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Socket } from 'socket.io-client';
import { TOKEN } from './fakeAuth.js';
import {
  api,
  clearAllData,
  clearChatData,
  connectSocket,
  emitAck,
  sleep,
  startTestServer,
  syncUser,
  tempId,
  waitForEvent,
  type SyncedUser,
  type TestServer,
} from './helpers.js';
import type { ConversationDTO, MessageDTO } from '../src/types.js';

vi.mock('../src/lib/firebaseAdmin.js', async () => {
  const { fakeVerifyIdToken } = await import('./fakeAuth.js');
  return { verifyIdToken: fakeVerifyIdToken };
});

const ctx: TestServer = await startTestServer();
const base = ctx.baseUrl;

let alice: SyncedUser;
let bob: SyncedUser;
let carol: SyncedUser;
let sockets: Socket[] = [];

async function connect(token: string): Promise<Socket> {
  const socket = await connectSocket(base, token);
  sockets.push(socket);
  return socket;
}

async function createGroup(memberIds: string[], name = 'Crew'): Promise<string> {
  const res = await api(base, TOKEN.a)
    .post('/api/conversations')
    .send({ type: 'group', name, participantIds: memberIds });
  if (res.status !== 201) throw new Error(`group create failed: ${JSON.stringify(res.body)}`);
  return res.body.conversation.id;
}

async function history(token: string, convId: string): Promise<MessageDTO[]> {
  const res = await api(base, token).get(`/api/conversations/${convId}/messages?limit=100`);
  return res.body.messages;
}

beforeAll(async () => {
  await clearAllData();
  alice = await syncUser(base, TOKEN.a);
  bob = await syncUser(base, TOKEN.b);
  carol = await syncUser(base, TOKEN.c);
  await syncUser(base, TOKEN.d);
});

beforeEach(async () => {
  await clearChatData();
});

afterEach(async () => {
  for (const s of sockets) s.close();
  sockets = [];
  await sleep(50);
});

afterAll(async () => {
  await ctx.close();
});

describe('group management', () => {
  it('rename: any participant, system message created, members notified', async () => {
    const convId = await createGroup([bob.id]);
    const a = await connect(TOKEN.a);

    const systemEvent = waitForEvent<MessageDTO>(
      a,
      'message:new',
      (m) => m.type === 'system' && /renamed/.test(m.body ?? ''),
    );
    const res = await api(base, TOKEN.b)
      .patch(`/api/conversations/${convId}`)
      .send({ name: 'Renamed Crew' });
    expect(res.status).toBe(200);
    expect(res.body.conversation.name).toBe('Renamed Crew');

    const system = await systemEvent;
    expect(system.body).toContain('Renamed Crew');

    const messages = await history(TOKEN.a, convId);
    expect(messages.some((m) => m.type === 'system')).toBe(true);
  });

  it('non-participant cannot rename or add members; direct chats cannot be managed', async () => {
    const convId = await createGroup([bob.id]);
    expect(
      (await api(base, TOKEN.c).patch(`/api/conversations/${convId}`).send({ name: 'Hijack' }))
        .status,
    ).toBe(403);
    expect(
      (
        await api(base, TOKEN.c)
          .post(`/api/conversations/${convId}/members`)
          .send({ participantIds: [carol.id] })
      ).status,
    ).toBe(403);

    const direct = await api(base, TOKEN.a)
      .post('/api/conversations')
      .send({ type: 'direct', otherUserId: bob.id });
    const directId = direct.body.conversation.id;
    expect(
      (await api(base, TOKEN.a).patch(`/api/conversations/${directId}`).send({ name: 'Nope' }))
        .status,
    ).toBe(403);
    expect(
      (
        await api(base, TOKEN.a)
          .post(`/api/conversations/${directId}/members`)
          .send({ participantIds: [carol.id] })
      ).status,
    ).toBe(403);
    expect((await api(base, TOKEN.a).post(`/api/conversations/${directId}/leave`).send({})).status).toBe(
      403,
    );
  });

  it('add member: new member sees history, receives subsequent live messages', async () => {
    const convId = await createGroup([bob.id]);
    const a = await connect(TOKEN.a);
    await emitAck(a, 'message:send', {
      conversationId: convId,
      clientTempId: tempId(),
      type: 'text',
      body: 'before carol',
    });

    // Carol is connected before being added.
    const c = await connect(TOKEN.c);
    const addedNotice = waitForEvent<ConversationDTO>(
      c,
      'conversation:updated',
      (dto) => dto.id === convId,
    );
    const res = await api(base, TOKEN.b)
      .post(`/api/conversations/${convId}/members`)
      .send({ participantIds: [carol.id] });
    expect(res.status).toBe(200);
    expect(res.body.conversation.participants).toHaveLength(3);
    await addedNotice;

    // Subsequent message reaches Carol live (socket joined the room).
    const live = waitForEvent<MessageDTO>(c, 'message:new', (m) => m.body === 'welcome carol');
    await emitAck(a, 'message:send', {
      conversationId: convId,
      clientTempId: tempId(),
      type: 'text',
      body: 'welcome carol',
    });
    await live;

    // And she can read the full history including pre-join messages.
    const messages = await history(TOKEN.c, convId);
    expect(messages.map((m) => m.body)).toContain('before carol');
    expect(messages.some((m) => m.type === 'system' && /added Carol/.test(m.body ?? ''))).toBe(
      true,
    );
  });

  it('add member validation: already-member 400, unknown/malformed 404', async () => {
    const convId = await createGroup([bob.id]);
    expect(
      (
        await api(base, TOKEN.a)
          .post(`/api/conversations/${convId}/members`)
          .send({ participantIds: [bob.id] })
      ).status,
    ).toBe(400);
    expect(
      (
        await api(base, TOKEN.a)
          .post(`/api/conversations/${convId}/members`)
          .send({ participantIds: ['64b64c2f4f1a2b3c4d5e6f70'] })
      ).status,
    ).toBe(404);
    expect(
      (
        await api(base, TOKEN.a)
          .post(`/api/conversations/${convId}/members`)
          .send({ participantIds: ['garbage-id'] })
      ).status,
    ).toBe(404);
  });

  it('remove member: non-creator forbidden, creator allowed, removed user evicted', async () => {
    const convId = await createGroup([bob.id, carol.id]);
    const c = await connect(TOKEN.c);
    const a = await connect(TOKEN.a);

    // Bob (not creator) cannot remove Carol.
    const forbidden = await api(base, TOKEN.b).delete(
      `/api/conversations/${convId}/members/${carol.id}`,
    );
    expect(forbidden.status).toBe(403);

    // Alice (creator) can. Carol gets conversation:removed.
    const removedNotice = waitForEvent<{ conversationId: string }>(c, 'conversation:removed');
    const res = await api(base, TOKEN.a).delete(`/api/conversations/${convId}/members/${carol.id}`);
    expect(res.status).toBe(200);
    expect(res.body.conversation.participants.map((p: SyncedUser) => p.id)).not.toContain(
      carol.id,
    );
    expect((await removedNotice).conversationId).toBe(convId);

    // Carol loses REST access and no longer receives live messages.
    expect((await api(base, TOKEN.c).get(`/api/conversations/${convId}/messages`)).status).toBe(
      403,
    );
    let carolGotMessage = false;
    c.on('message:new', (m: MessageDTO) => {
      if (m.body === 'after removal') carolGotMessage = true;
    });
    await emitAck(a, 'message:send', {
      conversationId: convId,
      clientTempId: tempId(),
      type: 'text',
      body: 'after removal',
    });
    await sleep(250);
    expect(carolGotMessage).toBe(false);

    // System message recorded for remaining members.
    const messages = await history(TOKEN.a, convId);
    expect(messages.some((m) => m.type === 'system' && /removed Carol/.test(m.body ?? ''))).toBe(
      true,
    );
  });

  it('leave group: member leaves, loses access, system message created', async () => {
    const convId = await createGroup([bob.id, carol.id]);
    const b = await connect(TOKEN.b);
    const removedNotice = waitForEvent<{ conversationId: string }>(b, 'conversation:removed');

    const res = await api(base, TOKEN.b).post(`/api/conversations/${convId}/leave`).send({});
    expect(res.status).toBe(200);
    expect((await removedNotice).conversationId).toBe(convId);

    expect((await api(base, TOKEN.b).get(`/api/conversations/${convId}/messages`)).status).toBe(
      403,
    );
    const list = await api(base, TOKEN.b).get('/api/conversations');
    expect(list.body.conversations.map((c: ConversationDTO) => c.id)).not.toContain(convId);

    const messages = await history(TOKEN.a, convId);
    expect(messages.some((m) => m.type === 'system' && /Bob left/.test(m.body ?? ''))).toBe(true);
  });

  it('group unread counts ignore system messages from others', async () => {
    const convId = await createGroup([bob.id]);
    // Alice renames → system message authored by Alice; Bob's unread stays 0.
    await api(base, TOKEN.a).patch(`/api/conversations/${convId}`).send({ name: 'New Name' });
    const list = await api(base, TOKEN.b).get('/api/conversations');
    const conv = list.body.conversations.find((c: ConversationDTO) => c.id === convId);
    expect(conv.unreadCount).toBe(0);
    expect(conv.lastMessage?.preview).toContain('renamed');
  });

  it('removed member cannot edit/delete/react to their old messages', async () => {
    const convId = await createGroup([bob.id, carol.id]);
    const c = await connect(TOKEN.c);
    const ack = await emitAck<{ message: MessageDTO }>(c, 'message:send', {
      conversationId: convId,
      clientTempId: tempId(),
      type: 'text',
      body: 'carol was here',
    });
    if (!ack.ok) throw new Error(ack.error);
    const messageId = ack.data.message.id;

    await api(base, TOKEN.a).delete(`/api/conversations/${convId}/members/${carol.id}`);

    const edit = await emitAck(c, 'message:edit', { messageId, body: 'edited from outside' });
    expect(edit.ok).toBe(false);
    const del = await emitAck(c, 'message:delete', { messageId });
    expect(del.ok).toBe(false);
    const react = await emitAck(c, 'message:react', { messageId, emoji: '👀' });
    expect(react.ok).toBe(false);
  });
});

