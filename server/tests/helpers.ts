import type { Server as HttpServer } from 'node:http';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { io as ioClient, type Socket } from 'socket.io-client';

/**
 * Integration-test harness: real Express app + Socket.IO server on an
 * ephemeral port, backed by a real (in-memory) MongoDB. The mongod binary
 * version is pinned so local and CI runs use the same build; it is cached
 * under node_modules/.cache/mongodb-memory-server after first download.
 */
export const MONGOD_VERSION = '8.3.16';

export interface TestServer {
  baseUrl: string;
  httpServer: HttpServer;
  close: () => Promise<void>;
}

export async function startTestServer(): Promise<TestServer> {
  // Optional integrations must be OFF so graceful-degradation paths are the
  // ones under test, regardless of the developer's shell environment.
  for (const key of [
    'MONGODB_URI',
    'FIREBASE_PROJECT_ID',
    'FIREBASE_CLIENT_EMAIL',
    'FIREBASE_PRIVATE_KEY',
    'CLOUDINARY_CLOUD_NAME',
    'CLOUDINARY_API_KEY',
    'CLOUDINARY_API_SECRET',
    'TENOR_API_KEY',
    'VAPID_PUBLIC_KEY',
    'VAPID_PRIVATE_KEY',
    'VAPID_SUBJECT',
    'GEMINI_API_KEY',
    'GEMINI_MODEL',
  ]) {
    delete process.env[key];
  }

  let mongo: MongoMemoryServer;
  try {
    mongo = await MongoMemoryServer.create({
      binary: { version: MONGOD_VERSION },
    });
  } catch (err) {
    throw new Error(
      `mongodb-memory-server could not start (mongod ${MONGOD_VERSION} download/run failed). ` +
        `Integration tests need network access on first run to fetch the binary, ` +
        `or a warm node_modules/.cache/mongodb-memory-server cache. Cause: ${
          err instanceof Error ? err.message : String(err)
        }`,
    );
  }
  await mongoose.connect(mongo.getUri());

  // Imported after env scrubbing so config.ts sees integrations as unset.
  const { createApp } = await import('../src/app.js');
  const { httpServer } = createApp();
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const address = httpServer.address();
  if (!address || typeof address === 'string') throw new Error('No server address');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    baseUrl,
    httpServer,
    close: async () => {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      await mongoose.disconnect();
      await mongo.stop();
    },
  };
}

/** Deletes every document except users (synced once per file in beforeAll). */
export async function clearChatData(): Promise<void> {
  for (const [name, collection] of Object.entries(mongoose.connection.collections)) {
    if (name === 'users') continue;
    await collection.deleteMany({});
  }
}

export async function clearAllData(): Promise<void> {
  for (const collection of Object.values(mongoose.connection.collections)) {
    await collection.deleteMany({});
  }
}

export function api(baseUrl: string, token?: string) {
  const agent = request(baseUrl);
  const withAuth = <T extends request.Test>(t: T): T =>
    token ? (t.set('Authorization', `Bearer ${token}`) as T) : t;
  return {
    get: (path: string) => withAuth(agent.get(path)),
    post: (path: string) => withAuth(agent.post(path)),
    patch: (path: string) => withAuth(agent.patch(path)),
    delete: (path: string) => withAuth(agent.delete(path)),
  };
}

export interface SyncedUser {
  id: string;
  displayName: string;
  email: string;
  avatarUrl: string | null;
  about: string | null;
}

export async function syncUser(
  baseUrl: string,
  token: string,
  body: Record<string, unknown> = {},
): Promise<SyncedUser> {
  const res = await api(baseUrl, token).post('/api/auth/sync').send(body);
  if (res.status !== 200) {
    throw new Error(`sync failed (${res.status}): ${JSON.stringify(res.body)}`);
  }
  return res.body.user as SyncedUser;
}

export function connectSocket(baseUrl: string, token: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = ioClient(baseUrl, {
      auth: { token },
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
    });
    const timer = setTimeout(() => reject(new Error('socket connect timeout')), 5_000);
    socket.on('connect', () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.on('connect_error', (err) => {
      clearTimeout(timer);
      socket.close();
      reject(err);
    });
  });
}

export interface AckOk<T> {
  ok: true;
  data: T;
}
export interface AckErr {
  ok: false;
  error: string;
}

export function emitAck<T = unknown>(
  socket: Socket,
  event: string,
  payload: unknown,
): Promise<AckOk<T> | AckErr> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`ack timeout for ${event}`)), 5_000);
    socket.emit(event, payload, (res: AckOk<T> | AckErr) => {
      clearTimeout(timer);
      resolve(res);
    });
  });
}

/** Waits for the next matching socket event; rejects on timeout. */
export function waitForEvent<T = unknown>(
  socket: Socket,
  event: string,
  predicate: (data: T) => boolean = () => true,
  timeoutMs = 5_000,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`timeout waiting for ${event}`));
    }, timeoutMs);
    const handler = (data: T) => {
      if (!predicate(data)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(data);
    };
    socket.on(event, handler);
  });
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let tempCounter = 0;
export const tempId = () => `temp-${++tempCounter}`;
