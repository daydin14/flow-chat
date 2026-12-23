import * as webpush from 'web-push'; // CJS package: named exports under ESM
import { Types } from 'mongoose';
import { config, pushConfigured } from '../config.js';
import { PushSubscription } from '../models/PushSubscription.js';

/**
 * Web Push delivery. Fully optional: when VAPID_* env vars are unset every
 * function here is a graceful no-op, so the app runs fine without push.
 */

if (pushConfigured) {
  webpush.setVapidDetails(
    config.VAPID_SUBJECT!,
    config.VAPID_PUBLIC_KEY!,
    config.VAPID_PRIVATE_KEY!,
  );
}

export interface PushPayload {
  title: string;
  body: string;
  conversationId: string;
  /** Path under the client base, e.g. "/flow-chat/". */
  url: string;
}

/** Sends a push to every subscription belonging to the given users.
 *  Dead subscriptions (404/410 from the push service) are pruned. */
export async function sendPushToUsers(userIds: string[], payload: PushPayload): Promise<void> {
  if (!pushConfigured || userIds.length === 0) return;
  const subscriptions = await PushSubscription.find({
    userId: { $in: userIds.map((id) => new Types.ObjectId(id)) },
  }).lean();
  if (subscriptions.length === 0) return;

  const body = JSON.stringify(payload);
  await Promise.allSettled(
    subscriptions.map(async (sub) => {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } },
          body,
          { TTL: 60 * 60 * 24 },
        );
      } catch (err: unknown) {
        const status =
          typeof err === 'object' && err !== null && 'statusCode' in err
            ? (err as { statusCode?: number }).statusCode
            : undefined;
        if (status === 404 || status === 410) {
          await PushSubscription.deleteOne({ _id: sub._id }).catch(() => undefined);
        }
      }
    }),
  );
}
