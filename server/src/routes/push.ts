import { Router } from 'express';
import { z } from 'zod';
import { Types } from 'mongoose';
import { config, pushConfigured } from '../config.js';
import { requireAuth, requireSyncedUser, type AuthedRequest } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { PushSubscription } from '../models/PushSubscription.js';

/**
 * Web Push subscription management. When VAPID_* env vars are unset,
 * /vapid-public-key reports configured: false and the client hides the
 * notifications toggle; subscribe attempts get a clear 503.
 */
export const pushRouter = Router();
pushRouter.use(requireAuth, requireSyncedUser);

pushRouter.get('/vapid-public-key', (_req, res) => {
  res.json({
    configured: pushConfigured,
    publicKey: pushConfigured ? config.VAPID_PUBLIC_KEY : null,
  });
});

const subscribeSchema = z.object({
  endpoint: z.string().url().max(2048),
  keys: z.object({
    p256dh: z.string().min(1).max(512),
    auth: z.string().min(1).max(512),
  }),
});

pushRouter.post('/subscribe', validateBody(subscribeSchema), async (req: AuthedRequest, res) => {
  if (!pushConfigured) {
    res.status(503).json({ error: 'Push notifications are not configured on the server yet' });
    return;
  }
  const body = req.body as z.infer<typeof subscribeSchema>;
  await PushSubscription.findOneAndUpdate(
    { endpoint: body.endpoint },
    {
      $set: {
        userId: new Types.ObjectId(req.userId),
        endpoint: body.endpoint,
        keys: body.keys,
      },
    },
    { upsert: true },
  );
  res.json({ ok: true });
});

const unsubscribeSchema = z.object({ endpoint: z.string().url().max(2048) });

pushRouter.delete(
  '/subscribe',
  validateBody(unsubscribeSchema),
  async (req: AuthedRequest, res) => {
    const { endpoint } = req.body as z.infer<typeof unsubscribeSchema>;
    await PushSubscription.deleteOne({
      endpoint,
      userId: new Types.ObjectId(req.userId),
    });
    res.json({ ok: true });
  },
);
