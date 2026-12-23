import { Router } from 'express';
import { z } from 'zod';
import { User } from '../models/User.js';
import { requireAuth, type AuthedRequest } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { toUserDTO } from '../services/serializers.js';

export const authRouter = Router();

const syncSchema = z.object({
  displayName: z.string().trim().min(1).max(80).optional(),
  avatarUrl: z.string().url().nullable().optional(),
});

/** Upserts the Mongo profile for the verified Firebase identity. */
authRouter.post('/sync', requireAuth, validateBody(syncSchema), async (req: AuthedRequest, res) => {
  const identity = req.identity!;
  const body = req.body as z.infer<typeof syncSchema>;

  const user = await User.findOneAndUpdate(
    { firebaseUid: identity.firebaseUid },
    {
      $setOnInsert: {
        firebaseUid: identity.firebaseUid,
        email: identity.email,
        displayName: body.displayName ?? identity.displayName,
        avatarUrl: body.avatarUrl ?? identity.avatarUrl,
      },
      $set: { lastSeenAt: new Date() },
    },
    { upsert: true, new: true },
  ).lean();

  res.json({ user: toUserDTO(user) });
});
