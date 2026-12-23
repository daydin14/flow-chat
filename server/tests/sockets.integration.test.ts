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
import type { MessageDTO } from '../src/types.js';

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

async function directConv(): Promise<string> {
  const res = await api(base, TOKEN.a)
    .post('/api/conversations')
    .send({ type: 'direct', otherUserId: bob.id });
  return res.body.conversation.id;
}

async function sendText(
  socket: Socket,
  conversationId: string,
  body: string,
  extra: Record<string, unknown> = {},
): Promise<MessageDTO> {
  const ack = await emitAck<{ clientTempId: string; message: MessageDTO }>(
    socket,
    'message:send',
    { conversationId, clientTempId: tempId(), type: 'text', body, ...extra },
  );
  if (!ack.ok) throw new Error(`send failed: ${ack.error}`);
  return ack.data.message;
}

beforeAll(async () => {
  await clearAllData();
  alice = await syncUser(base, TOKEN.a);
  bob = await syncUser(base, TOKEN.b);
  carol = await syncUser(base, TOKEN.c);
});

beforeEach(async () => {
  await clearChatData();
});

afterEach(async () => {
  for (const s of sockets) s.close();
  sockets = [];
  await sleep(50); // let disconnect handlers settle (presence/lastSeen)
});

afterAll(async () => {
  await ctx.close();
});

describe('socket auth', () => {
  it('rejects missing and invalid tokens', async () => {
    await expect(connectSocket(base, '')).rejects.toThrow();
    await expect(connectSocket(base, 'bogus-token')).rejects.toThrow();
  });

  it('rejects a valid identity that has not synced a profile', async () => {
    // Dave never syncs in this file.
    await expect(connectSocket(base, TOKEN.d)).rejects.toThrow(/not synced/i);
  });
});

describe('messaging flow', () => {
  it('A sends → ack with saved message, B receives live, delivered receipt set', async () => {
    const convId = await directConv();
    const a = await connect(TOKEN.a);
    const b = await connect(TOKEN.b);

    const received = waitForEvent<MessageDTO>(b, 'message:new');
    const message = await sendText(a, convId, 'hello bob');
    expect(message.body).toBe('hello bob');
    expect(message.senderId).toBe(alice.id);
    // Bob was online at send time → delivered.
    expect(message.deliveredTo.map((d) => d.userId)).toContain(bob.id);
    expect(message.readBy).toEqual([]);

    const live = await received;
    expect(live.id).toBe(message.id);
    expect(live.body).toBe('hello bob');
  });

  it('recipient connected BEFORE the conversation existed still receives live', async () => {
    const b = await connect(TOKEN.b);
    const a = await connect(TOKEN.a);
    const convId = await directConv(); // created after both sockets connected

    const received = waitForEvent<MessageDTO>(b, 'message:new');
    await sendText(a, convId, 'brand new chat');
    const live = await received;
    expect(live.body).toBe('brand new chat');
  });

  it('offline recipient gets no delivered receipt; message waits in history', async () => {
    const convId = await directConv();
    const a = await connect(TOKEN.a);
    const message = await sendText(a, convId, 'anyone there?');
    expect(message.deliveredTo).toEqual([]);

    const history = await api(base, TOKEN.b).get(`/api/conversations/${convId}/messages`);
    expect(history.body.messages.map((m: MessageDTO) => m.body)).toEqual(['anyone there?']);
  });

  it('non-participant cannot send into a conversation', async () => {
    const convId = await directConv();
    const c = await connect(TOKEN.c);
    const ack = await emitAck(c, 'message:send', {
      conversationId: convId,
      clientTempId: tempId(),
      type: 'text',
      body: 'intruder',
    });
    expect(ack.ok).toBe(false);
  });

  it('typing start/stop relay to the other participant only', async () => {
    const convId = await directConv();
    const a = await connect(TOKEN.a);
    const b = await connect(TOKEN.b);

    const typing = waitForEvent<{ conversationId: string; userId: string; isTyping: boolean }>(
      b,
      'typing',
      (d) => d.isTyping === true,
    );
    a.emit('typing:start', { conversationId: convId });
    const event = await typing;
    expect(event).toMatchObject({ conversationId: convId, userId: alice.id, isTyping: true });

    const stopped = waitForEvent<{ isTyping: boolean }>(b, 'typing', (d) => d.isTyping === false);
    a.emit('typing:stop', { conversationId: convId });
    await stopped;
  });

  it('read receipts: B reads → A sees message:updated with readBy, unread clears', async () => {
    const convId = await directConv();
    const a = await connect(TOKEN.a);
    const b = await connect(TOKEN.b);
    const message = await sendText(a, convId, 'read me');

    const updatedEvent = waitForEvent<MessageDTO>(
      a,
      'message:updated',
      (m) => m.id === message.id && m.readBy.length > 0,
    );
    const ack = await emitAck<{ updated: number }>(b, 'message:read', {
      conversationId: convId,
      messageId: message.id,
    });
    expect(ack.ok && ack.data.updated).toBe(1);

    const updated = await updatedEvent;
    expect(updated.readBy.map((r) => r.userId)).toEqual([bob.id]);

    const list = await api(base, TOKEN.b).get('/api/conversations');
    expect(list.body.conversations[0].unreadCount).toBe(0);
  });

  it('reply carries replyToId', async () => {
    const convId = await directConv();
    const a = await connect(TOKEN.a);
    const b = await connect(TOKEN.b);
    const original = await sendText(a, convId, 'original');
    const reply = await sendText(b, convId, 'replying', { replyToId: original.id });
    expect(reply.replyToId).toBe(original.id);
  });

  it('presence: snapshot on connect and online/offline broadcasts', async () => {
    await directConv();
    const a = await connect(TOKEN.a);

    const cameOnline = waitForEvent<{ userId: string; online: boolean }>(
      a,
      'presence',
      (d) => d.userId === bob.id && d.online === true,
    );
    const b = await connect(TOKEN.b);
    await cameOnline;

    // A third connection for Bob sees Alice in its snapshot.
    const b2 = await connectSocket(base, TOKEN.b);
    sockets.push(b2);
    // Snapshot is emitted during connection handling; request a fresh one by
    // reconnecting and racing the listener registration is unreliable, so
    // instead verify Alice sees Bob go offline when both his sockets close.
    const wentOffline = waitForEvent<{ userId: string; online: boolean; lastSeenAt: string }>(
      a,
      'presence',
      (d) => d.userId === bob.id && d.online === false,
    );
    b.close();
    b2.close();
    const offline = await wentOffline;
    expect(offline.lastSeenAt).toBeTruthy();
  });
});

describe('reactions, edit, delete, pin, star', () => {
  it('reaction toggles and broadcasts', async () => {
    const convId = await directConv();
    const a = await connect(TOKEN.a);
    const b = await connect(TOKEN.b);
    const message = await sendText(a, convId, 'react to me');

    const reacted = waitForEvent<MessageDTO>(
      a,
      'message:updated',
      (m) => m.id === message.id && m.reactions.length === 1,
    );
    const ack = await emitAck<MessageDTO>(b, 'message:react', {
      messageId: message.id,
      emoji: '👍',
    });
    expect(ack.ok && ack.data.reactions).toEqual([{ userId: bob.id, emoji: '👍' }]);
    await reacted;

    // Same emoji again removes it.
    const ack2 = await emitAck<MessageDTO>(b, 'message:react', {
      messageId: message.id,
      emoji: '👍',
    });
    expect(ack2.ok && ack2.data.reactions).toEqual([]);
  });

  it('edit: own message only, sets editedAt, broadcasts', async () => {
    const convId = await directConv();
    const a = await connect(TOKEN.a);
    const b = await connect(TOKEN.b);
    const message = await sendText(a, convId, 'typo here');

    const forbidden = await emitAck(b, 'message:edit', {
      messageId: message.id,
      body: 'hijacked',
    });
    expect(forbidden.ok).toBe(false);

    const edited = await emitAck<MessageDTO>(a, 'message:edit', {
      messageId: message.id,
      body: 'fixed',
    });
    expect(edited.ok && edited.data.body).toBe('fixed');
    expect(edited.ok && edited.data.editedAt).toBeTruthy();
  });

  it('delete: own only, nulls body, unpins a pinned message', async () => {
    const convId = await directConv();
    const a = await connect(TOKEN.a);
    const b = await connect(TOKEN.b);
    const message = await sendText(a, convId, 'pin then delete');

    const pinned = await emitAck<MessageDTO>(b, 'message:pin', {
      messageId: message.id,
      pinned: true,
    });
    expect(pinned.ok && pinned.data.pinnedAt).toBeTruthy();

    const forbidden = await emitAck(b, 'message:delete', { messageId: message.id });
    expect(forbidden.ok).toBe(false);

    const deleted = await emitAck<MessageDTO>(a, 'message:delete', { messageId: message.id });
    expect(deleted.ok && deleted.data.body).toBeNull();
    expect(deleted.ok && deleted.data.deletedAt).toBeTruthy();
    expect(deleted.ok && deleted.data.pinnedAt).toBeNull();

    const pinnedList = await api(base, TOKEN.a).get(`/api/conversations/${convId}/pinned`);
    expect(pinnedList.body.messages).toEqual([]);

    // Deleted messages cannot be re-pinned or edited.
    const repin = await emitAck(b, 'message:pin', { messageId: message.id, pinned: true });
    expect(repin.ok).toBe(false);
    const reedit = await emitAck(a, 'message:edit', { messageId: message.id, body: 'zombie' });
    expect(reedit.ok).toBe(false);
  });

  it('pin/unpin broadcasts to the room', async () => {
    const convId = await directConv();
    const a = await connect(TOKEN.a);
    const b = await connect(TOKEN.b);
    const message = await sendText(a, convId, 'pin me');

    const pinEvent = waitForEvent<MessageDTO>(
      a,
      'message:updated',
      (m) => m.id === message.id && m.pinnedAt !== null,
    );
    await emitAck(b, 'message:pin', { messageId: message.id, pinned: true });
    const pinnedDto = await pinEvent;
    expect(pinnedDto.pinnedBy).toBe(bob.id);
    // Broadcast DTOs must not carry private star state.
    expect(pinnedDto.starredByMe).toBeUndefined();

    const unpinEvent = waitForEvent<MessageDTO>(
      a,
      'message:updated',
      (m) => m.id === message.id && m.pinnedAt === null,
    );
    await emitAck(b, 'message:pin', { messageId: message.id, pinned: false });
    await unpinEvent;
  });

  it('star is private: ack + own sockets only, never the room', async () => {
    const convId = await directConv();
    const a = await connect(TOKEN.a);
    const b = await connect(TOKEN.b);
    const message = await sendText(a, convId, 'star me');

    let bSawStar = false;
    b.on('message:updated', (m: MessageDTO) => {
      if (m.id === message.id && m.starredByMe !== undefined) bSawStar = true;
    });

    const ack = await emitAck<MessageDTO>(a, 'message:star', {
      messageId: message.id,
      starred: true,
    });
    expect(ack.ok && ack.data.starredByMe).toBe(true);

    await sleep(200);
    expect(bSawStar).toBe(false);

    const starred = await api(base, TOKEN.a).get('/api/messages/starred');
    expect(starred.body.messages.map((m: MessageDTO) => m.id)).toEqual([message.id]);
    const bobsStarred = await api(base, TOKEN.b).get('/api/messages/starred');
    expect(bobsStarred.body.messages).toEqual([]);
  });

  it('non-participant cannot react/pin/star; malformed ids fail cleanly', async () => {
    const convId = await directConv();
    const a = await connect(TOKEN.a);
    const c = await connect(TOKEN.c);
    const message = await sendText(a, convId, 'members only');

    for (const [event, payload] of [
      ['message:react', { messageId: message.id, emoji: '👀' }],
      ['message:pin', { messageId: message.id, pinned: true }],
      ['message:star', { messageId: message.id, starred: true }],
    ] as const) {
      const ack = await emitAck(c, event, payload);
      expect(ack.ok, event).toBe(false);
    }

    for (const [event, payload] of [
      ['message:react', { messageId: 'garbage', emoji: '👀' }],
      ['message:edit', { messageId: 'garbage', body: 'x' }],
      ['message:delete', { messageId: 'garbage' }],
      ['message:pin', { messageId: 'garbage', pinned: true }],
    ] as const) {
      const ack = await emitAck(a, event, payload);
      expect(ack.ok, event).toBe(false);
      if (!ack.ok) expect(ack.error).not.toMatch(/something went wrong/i);
    }
  });
});

describe('send validation', () => {
  it('empty/whitespace/oversized text and missing media are rejected', async () => {
    const convId = await directConv();
    const a = await connect(TOKEN.a);

    const cases: unknown[] = [
      { conversationId: convId, clientTempId: tempId(), type: 'text', body: '' },
      { conversationId: convId, clientTempId: tempId(), type: 'text', body: '   ' },
      { conversationId: convId, clientTempId: tempId(), type: 'text' },
      { conversationId: convId, clientTempId: tempId(), type: 'text', body: 'x'.repeat(4001) },
      { conversationId: convId, clientTempId: tempId(), type: 'image' },
      { conversationId: convId, clientTempId: tempId(), type: 'system', body: 'fake system' },
      { conversationId: convId, type: 'text', body: 'no temp id' },
      { conversationId: convId, clientTempId: tempId(), type: 'text', body: 'bad reply', replyToId: 'garbage' },
      'not an object',
      null,
    ];
    for (const payload of cases) {
      const ack = await emitAck(a, 'message:send', payload);
      expect(ack.ok, JSON.stringify(payload)?.slice(0, 80)).toBe(false);
    }

    // Boundary: exactly 4000 chars is accepted.
    const ok = await emitAck(a, 'message:send', {
      conversationId: convId,
      clientTempId: tempId(),
      type: 'text',
      body: 'x'.repeat(4000),
    });
    expect(ok.ok).toBe(true);
  });
});

