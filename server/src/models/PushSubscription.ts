import { Schema, model, type InferSchemaType } from 'mongoose';

/** Web Push subscription (spec section 3). One row per browser/device;
 *  endpoint is unique so re-subscribing the same browser upserts. */
const pushSubscriptionSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    endpoint: { type: String, required: true, unique: true },
    keys: {
      type: new Schema(
        {
          p256dh: { type: String, required: true },
          auth: { type: String, required: true },
        },
        { _id: false },
      ),
      required: true,
    },
  },
  { timestamps: true },
);

export type PushSubscriptionDoc = InferSchemaType<typeof pushSubscriptionSchema>;
export const PushSubscription = model('PushSubscription', pushSubscriptionSchema);
