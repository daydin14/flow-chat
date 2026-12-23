import { Schema, model, type InferSchemaType } from 'mongoose';

const conversationSchema = new Schema(
  {
    type: { type: String, enum: ['direct', 'group'], required: true },
    name: { type: String, default: null, trim: true, maxlength: 80 },
    avatarUrl: { type: String, default: null },
    participantIds: [{ type: Schema.Types.ObjectId, ref: 'User', index: true }],
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    // Sorted "idA:idB" for direct chats; unique so a pair can only ever have
    // one direct conversation. Null for groups (sparse index ignores nulls
    // only when the field is absent, so groups omit it entirely).
    directKey: { type: String, unique: true, sparse: true },
    lastMessage: {
      type: new Schema(
        {
          messageId: { type: Schema.Types.ObjectId, ref: 'Message', required: true },
          senderId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
          preview: { type: String, required: true, maxlength: 200 },
          sentAt: { type: Date, required: true },
        },
        { _id: false },
      ),
      default: null,
    },
  },
  { timestamps: true },
);

export type ConversationDoc = InferSchemaType<typeof conversationSchema>;
export const Conversation = model('Conversation', conversationSchema);
