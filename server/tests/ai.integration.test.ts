import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Socket } from 'socket.io-client';
import { TOKEN } from './fakeAuth.js';
import {
  api,
  clearChatData,
  connectSocket,
  emitAck,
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

/**
 * The AI provider is mocked: no Gemini key, no network. `__mock` lets each
 * test flip configured state and script generateText responses/failures,
 * including the typed errors the real service throws.
 */
vi.mock('../src/services/ai.js', () => {
  class AiNotConfiguredError extends Error {
    constructor() {
      super('Flow AI is not configured on the server yet (GEMINI_API_KEY unset)');
      this.name = 'AiNotConfiguredError';
    }
  }
  class FlowRestingError extends Error {
    constructor() {
      super('Flow is resting — the free AI tier is rate-limited right now. Try again in a moment.');
      this.name = 'FlowRestingError';
    }
  }
  class AiUpstreamError extends Error {
    constructor(message = 'Flow could not reach the AI service right now') {
      super(message);
      this.name = 'AiUpstreamError';
    }
  }
  const __mock = {
    configured: true,
    calls: [] as { prompt: string }[],
    impl: async (_prompt: string): Promise<string> => 'Mocked Flow answer.',
  };
  return {
    AiNotConfiguredError,
    FlowRestingError,
    AiUpstreamError,
    __mock,
    isAiConfigured: () => __mock.configured,
    generateText: async (prompt: string) => {
      if (!__mock.configured) throw new AiNotConfiguredError();
      __mock.calls.push({ prompt });
      return __mock.impl(prompt);
    },
  };
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const aiMock = ((await import('../src/services/ai.js')) as any).__mock as {
  configured: boolean;
  calls: { prompt: string }[];
  impl: (prompt: string) => Promise<string>;
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { FlowRestingError, AiUpstreamError } = (await import('../src/services/ai.js')) as any;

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

async function sendText(socket: Socket, conversationId: string, body: string): Promise<MessageDTO> {
  const ack = await emitAck<{ clientTempId: string; message: MessageDTO }>(
    socket,
    'message:send',
    { conversationId, clientTempId: tempId(), type: 'text', body },
  );
  if (!ack.ok) throw new Error(`send failed: ${ack.error}`);
  return ack.data.message;
}

beforeAll(async () => {
  alice = await syncUser(base, TOKEN.a);
  bob = await syncUser(base, TOKEN.b);
  carol = await syncUser(base, TOKEN.c);
  const { resetFlowUserCache } = await import('../src/services/flow.js');
  resetFlowUserCache();
});

beforeEach(async () => {
  await clearChatData();
  aiMock.configured = true;
  aiMock.calls = [];
  aiMock.impl = async () => 'Mocked Flow answer.';
});

afterAll(async () => {
  for (const socket of sockets) socket.close();
  await ctx.close();
});

describe('Flow AI status + not-configured degradation', () => {
  it('reports configured state', async () => {
    const on = await api(base, TOKEN.a).get('/api/ai/status');
    expect(on.status).toBe(200);
    expect(on.body).toEqual({ configured: true });

    aiMock.configured = false;
    const off = await api(base, TOKEN.a).get('/api/ai/status');
    expect(off.body).toEqual({ configured: false });
  });

  it('AI endpoints fail cleanly with 503 when not configured', async () => {
    aiMock.configured = false;
    const conversationId = await directConv();
    const res = await api(base, TOKEN.a)
      .post('/api/ai/summarize')
      .send({ conversationId });
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('ai_not_configured');
    expect(res.body.error).toMatch(/not configured/i);
    expect(aiMock.calls).toHaveLength(0);
  });

  it('requires auth', async () => {
    const res = await api(base).get('/api/ai/status');
    expect(res.status).toBe(401);
  });
});

describe('Flow AI endpoints (mocked provider)', () => {
  it('summarizes with transcript context and participant check', async () => {
    const conversationId = await directConv();
    const aliceSocket = await connect(TOKEN.a);
    const bobSocket = await connect(TOKEN.b);
    await sendText(bobSocket, conversationId, 'We are meeting Saturday at noon');
    await sendText(aliceSocket, conversationId, 'I will book the restaurant');
    aiMock.impl = async () => 'Plans for Saturday.\n• Meet at noon';

    const res = await api(base, TOKEN.a).post('/api/ai/summarize').send({ conversationId });
    expect(res.status).toBe(200);
    expect(res.body.summary).toContain('Saturday');
    expect(res.body.messageCount).toBeGreaterThan(0);
    // Context actually reached the provider, with names.
    expect(aiMock.calls[0].prompt).toContain('meeting Saturday');
    expect(aiMock.calls[0].prompt).toContain('Bob');

    // Carol is not a participant.
    const forbidden = await api(base, TOKEN.c)
      .post('/api/ai/summarize')
      .send({ conversationId });
    expect(forbidden.status).toBe(403);
  });

  it('smart replies parse JSON and fall back to lines', async () => {
    const conversationId = await directConv();
    const bobSocket = await connect(TOKEN.b);
    await sendText(bobSocket, conversationId, 'Are you coming Saturday?');

    aiMock.impl = async () => '["Yes, count me in!", "What time?", "Can I bring snacks?"]';
    const res = await api(base, TOKEN.a)
      .post('/api/ai/smart-replies')
      .send({ conversationId });
    expect(res.status).toBe(200);
    expect(res.body.replies).toEqual(['Yes, count me in!', 'What time?', 'Can I bring snacks?']);

    aiMock.impl = async () => '- Sounds good\n- Maybe later\n- Let me check';
    const fallback = await api(base, TOKEN.b)
      .post('/api/ai/smart-replies')
      .send({ conversationId });
    expect(fallback.body.replies).toEqual(['Sounds good', 'Maybe later', 'Let me check']);
  });

  it('translates a message with participant check', async () => {
    const conversationId = await directConv();
    const bobSocket = await connect(TOKEN.b);
    const message = await sendText(bobSocket, conversationId, 'Hola, ¿cómo estás?');
    aiMock.impl = async () =>
      '{"translation":"Hi, how are you?","sourceLanguage":"Spanish"}';

    const res = await api(base, TOKEN.a)
      .post('/api/ai/translate')
      .send({ messageId: message.id });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ translation: 'Hi, how are you?', sourceLanguage: 'Spanish' });

    const forbidden = await api(base, TOKEN.c)
      .post('/api/ai/translate')
      .send({ messageId: message.id });
    expect(forbidden.status).toBe(403);

    const missing = await api(base, TOKEN.a)
      .post('/api/ai/translate')
      .send({ messageId: 'not-an-id' });
    expect(missing.status).toBe(404);
  });

  it('extracts action items', async () => {
    const conversationId = await directConv();
    const aliceSocket = await connect(TOKEN.a);
    await sendText(aliceSocket, conversationId, 'Bob, please book the restaurant by Friday');
    aiMock.impl = async () => '[{"text":"Book the restaurant by Friday","owner":"Bob"}]';

    const res = await api(base, TOKEN.b)
      .post('/api/ai/action-items')
      .send({ conversationId });
    expect(res.status).toBe(200);
    expect(res.body.items).toEqual([{ text: 'Book the restaurant by Friday', owner: 'Bob' }]);
  });

  it('ask answers with conversation context', async () => {
    const conversationId = await directConv();
    const bobSocket = await connect(TOKEN.b);
    await sendText(bobSocket, conversationId, 'The party is at my place, 7pm');
    aiMock.impl = async (prompt) => {
      expect(prompt).toContain('party is at my place');
      return 'The party is at Bob\'s place at 7pm.';
    };
    const res = await api(base, TOKEN.a)
      .post('/api/ai/ask')
      .send({ conversationId, question: 'Where is the party?' });
    expect(res.status).toBe(200);
    expect(res.body.answer).toContain('7pm');
  });

  it('maps rate-limit to 429 flow_resting and upstream to 502', async () => {
    const conversationId = await directConv();
    const aliceSocket = await connect(TOKEN.a);
    await sendText(aliceSocket, conversationId, 'Seed message so summarize calls the AI');
    aiMock.impl = async () => {
      throw new FlowRestingError();
    };
    const resting = await api(base, TOKEN.c)
      .post('/api/ai/ask')
      .send({ conversationId, question: 'hi' });
    // Carol is not a participant, so participant check fires first — use Bob
    // for the resting assertion instead.
    expect(resting.status).toBe(403);

    const restingBob = await api(base, TOKEN.b)
      .post('/api/ai/summarize')
      .send({ conversationId });
    expect(restingBob.status).toBe(429);
    expect(restingBob.body.code).toBe('flow_resting');
    expect(restingBob.body.error).toMatch(/resting/i);

    aiMock.impl = async () => {
      throw new AiUpstreamError();
    };
    const upstream = await api(base, TOKEN.b)
      .post('/api/ai/action-items')
      .send({ conversationId });
    expect(upstream.status).toBe(502);
    expect(upstream.body.code).toBe('ai_upstream');
  });

  it('validates request bodies', async () => {
    const res = await api(base, TOKEN.a).post('/api/ai/ask').send({ conversationId: 'x' });
    expect(res.status).toBe(400);
  });
});

describe('@Flow mentions', () => {
  it('replies in-conversation as Flow, async after ack', async () => {
    const conversationId = await directConv();
    const aliceSocket = await connect(TOKEN.a);
    const bobSocket = await connect(TOKEN.b);
    await sendText(bobSocket, conversationId, 'Lunch tomorrow at the usual place?');
    aiMock.impl = async () => 'You are meeting for lunch tomorrow at the usual place.';

    const flowReply = waitForEvent<MessageDTO>(
      bobSocket,
      'message:new',
      (m) => m.type === 'flow',
      8_000,
    );
    const ackMessage = await sendText(
      aliceSocket,
      conversationId,
      '@Flow what are our lunch plans?',
    );
    expect(ackMessage.type).toBe('text');

    const reply = await flowReply;
    expect(reply.body).toContain('lunch tomorrow');
    expect(reply.senderId).not.toBe(alice.id);
    expect(reply.senderId).not.toBe(bob.id);

    // Persisted in history as a flow message.
    const history = await api(base, TOKEN.a).get(
      `/api/conversations/${conversationId}/messages`,
    );
    const flowMessages = (history.body.messages as MessageDTO[]).filter(
      (m) => m.type === 'flow',
    );
    expect(flowMessages).toHaveLength(1);
  });

  it('posts a resting message when rate-limited', async () => {
    const conversationId = await directConv();
    const aliceSocket = await connect(TOKEN.a);
    aiMock.impl = async () => {
      throw new FlowRestingError();
    };
    const flowReply = waitForEvent<MessageDTO>(
      aliceSocket,
      'message:new',
      (m) => m.type === 'flow',
      8_000,
    );
    await sendText(aliceSocket, conversationId, '@Flow summarize this');
    const reply = await flowReply;
    expect(reply.body).toMatch(/resting/i);
  });

  it('posts a setup note when not configured, and ignores non-mentions', async () => {
    const conversationId = await directConv();
    const aliceSocket = await connect(TOKEN.a);
    aiMock.configured = false;

    let flowCount = 0;
    aliceSocket.on('message:new', (m: MessageDTO) => {
      if (m.type === 'flow') flowCount += 1;
    });

    await sendText(aliceSocket, conversationId, 'workflow chat, no mention here');
    await new Promise((r) => setTimeout(r, 400));
    expect(flowCount).toBe(0);

    const flowReply = waitForEvent<MessageDTO>(
      aliceSocket,
      'message:new',
      (m) => m.type === 'flow',
      8_000,
    );
    await sendText(aliceSocket, conversationId, '@Flow hello?');
    const reply = await flowReply;
    expect(reply.body).toMatch(/not set up/i);
    expect(aiMock.calls).toHaveLength(0);
  });
});
