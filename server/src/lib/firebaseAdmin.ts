import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { config, firebaseConfigured } from '../config.js';

let auth: Auth | null = null;

if (firebaseConfigured) {
  const app: App =
    getApps()[0] ??
    initializeApp({
      credential: cert({
        projectId: config.FIREBASE_PROJECT_ID,
        clientEmail: config.FIREBASE_CLIENT_EMAIL,
        // Railway/dashboard env vars store the PEM with literal \n sequences.
        privateKey: config.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
      }),
    });
  auth = getAuth(app);
} else {
  console.warn(
    'Firebase Admin is not configured (FIREBASE_* env vars missing). ' +
      'Authenticated routes will return 503 until it is.',
  );
}

export interface VerifiedIdentity {
  firebaseUid: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
}

/** Verifies a Firebase ID token. Returns null when auth is unconfigured;
 *  throws when the token is present but invalid. */
export async function verifyIdToken(token: string): Promise<VerifiedIdentity | null> {
  if (!auth) return null;
  const decoded = await auth.verifyIdToken(token);
  return {
    firebaseUid: decoded.uid,
    email: decoded.email ?? '',
    displayName: decoded.name ?? decoded.email?.split('@')[0] ?? 'Flow Chat user',
    avatarUrl: decoded.picture ?? null,
  };
}
