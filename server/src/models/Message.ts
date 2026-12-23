import { Schema, model, type InferSchemaType } from 'mongoose';

const reactionSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    emoji: { type: String, required: true, maxlength: 16 },
  },
  { _id: false },
);

const readReceiptSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    readAt: { type: Date, required: true },
  },
  { _id: false },
);

const deliveryReceiptSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    deliveredAt: { type: Date, required: true },
  },
  { _id: false },
);

const messageSchema = new Schema(
  {
    conversationId: { type: Schema.Types.ObjectId, ref: 'Conversation', required: true },
    senderId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    type: {
      type: String,
      enum: ['text', 'image', 'voice', 'gif', 'file', 'system', 'flow'],
      required: true,
    },
    body: { type: String, default: null, maxlength: 4000 },
    mediaUrl: { type: String, default: null },
    mediaMeta: {
      type: new Schema(
        {
          width: Number,
          height: Number,
          durationSec: Number,
          sizeBytes: Number,
          mimeType: String,
          peaks: { type: [Number], default: undefined },
        },
        { _id: false },
      ),
      default: null,
    },
    replyToId: { type: Schema.Types.ObjectId, ref: 'Message', default: null },
    reactions: { type: [reactionSchema], default: [] },
    readBy: { type: [readReceiptSchema], default: [] },
    deliveredTo: { type: [deliveryReceiptSchema], default: [] },
    editedAt: { type: Date, default: null },
    // Phase 2: pins are conversation-wide; stars are per-user and private.
    pinnedAt: { type: Date, default: null },
    pinnedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    starredBy: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    deletedAt: { type: Date, default: null },
    sentAt: { type: Date, default: () => new Date() },
  },
  { timestamps: false },
);

messageSchema.index({ conversationId: 1, sentAt: -1 });
messageSchema.index({ conversationId: 1, pinnedAt: -1 });
messageSchema.index({ starredBy: 1, sentAt: -1 });

export type MessageDoc = InferSchemaType<typeof messageSchema>;
export const Message = model('Message', messageSchema);
