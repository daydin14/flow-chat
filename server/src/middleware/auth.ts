import type { NextFunction, Request, Response } from 'express';
import { User } from '../models/User.js';
import { verifyIdToken, type VerifiedIdentity } from '../lib/firebaseAdmin.js';

export interface AuthedRequest extends Request {
  identity?: VerifiedIdentity;
  /** Mongo user id (string), set once the profile has been synced. */
  userId?: string;
}

function bearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return null;
  return header.slice('Bearer '.length).trim() || null;
}

/**
 * Verifies the Firebase ID token and resolves the synced Mongo user.
 * The server never trusts a client-supplied identity — only the token.
 */
export async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const token = bearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Missing bearer token' });
    return;
  }
  let identity: VerifiedIdentity | null;
  try {
    identity = await verifyIdToken(token);
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' });
    return;
  }
  if (!identity) {
    res.status(503).json({ error: 'Auth is not configured on the server yet' });
    return;
  }
  req.identity = identity;
  const user = await User.findOne({ firebaseUid: identity.firebaseUid }).select('_id').lean();
  if (user) req.userId = String(user._id);
  next();
}

/** For routes that need a synced profile (everything except /auth/sync). */
export function requireSyncedUser(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.userId) {
    res.status(409).json({ error: 'Profile not synced yet — call POST /api/auth/sync first' });
    return;
  }
  next();
}
