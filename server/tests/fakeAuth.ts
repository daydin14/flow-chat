/**
 * Fake Firebase identities for integration tests. The real
 * src/lib/firebaseAdmin.ts is replaced via vi.mock in each test file with
 * fakeVerifyIdToken below, so tests mint users by sending
 * `Authorization: Bearer <token>` (REST) or handshake auth { token } (sockets).
 * No production code changes; the mock only exists inside Vitest.
 */
export interface FakeIdentity {
  firebaseUid: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
}

export const FAKE_USERS: Record<string, FakeIdentity> = {
  'test-user-a': {
    firebaseUid: 'uid-a',
    email: 'alice@test.dev',
    displayName: 'Alice',
    avatarUrl: null,
  },
  'test-user-b': {
    firebaseUid: 'uid-b',
    email: 'bob@test.dev',
    displayName: 'Bob',
    avatarUrl: null,
  },
  'test-user-c': {
    firebaseUid: 'uid-c',
    email: 'carol@test.dev',
    displayName: 'Carol',
    avatarUrl: null,
  },
  'test-user-d': {
    firebaseUid: 'uid-d',
    email: 'dave@test.dev',
    displayName: 'Dave',
    avatarUrl: null,
  },
};

export const TOKEN = {
  a: 'test-user-a',
  b: 'test-user-b',
  c: 'test-user-c',
  d: 'test-user-d',
} as const;

export async function fakeVerifyIdToken(token: string): Promise<FakeIdentity> {
  const identity = FAKE_USERS[token];
  if (!identity) throw new Error('Invalid or expired token');
  return identity;
}
