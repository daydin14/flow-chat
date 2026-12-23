/**
 * Pure chat logic, kept free of database access so it can be unit-tested
 * directly. The DB-backed services build on these helpers.
 */

/** Canonical key for a 1:1 conversation: order-independent, so A→B and B→A
 *  resolve to the same direct conversation. */
export function directConversationKey(userIdA: string, userIdB: string): string {
  if (userIdA === userIdB) {
    throw new Error('A direct conversation needs two different users');
  }
  return [userIdA, userIdB].sort().join(':');
}

export interface ReadableMessage {
  senderId: string;
  readBy: { userId: string; readAt: Date }[];
  deliveredTo: { userId: string; deliveredAt: Date }[];
  deletedAt?: Date | null;
}

/** Unread = sent by someone else and not yet read by this user. */
export function countUnread(messages: ReadableMessage[], userId: string): number {
  return messages.filter(
    (m) => m.senderId !== userId && !m.readBy.some((r) => r.userId === userId),
  ).length;
}

/**
 * Returns a new readBy array with this user's receipt added.
 * Idempotent: re-reading never duplicates or moves the original timestamp.
 * The sender never gets a read receipt on their own message.
 */
export function applyReadReceipt(
  message: ReadableMessage,
  userId: string,
  at: Date,
): { userId: string; readAt: Date }[] {
  if (message.senderId === userId) return message.readBy;
  if (message.readBy.some((r) => r.userId === userId)) return message.readBy;
  return [...message.readBy, { userId, readAt: at }];
}

export type ReceiptState = 'sent' | 'delivered' | 'read';

/**
 * Tick state for one of the sender's own messages:
 * - 'read' once every other participant has read it
 * - 'delivered' once every other participant's client has received it
 * - 'sent' otherwise
 */
export function receiptState(
  message: ReadableMessage,
  otherParticipantIds: string[],
): ReceiptState {
  if (otherParticipantIds.length === 0) return 'sent';
  const readIds = new Set(message.readBy.map((r) => r.userId));
  if (otherParticipantIds.every((id) => readIds.has(id))) return 'read';
  const deliveredIds = new Set(message.deliveredTo.map((d) => d.userId));
  if (otherParticipantIds.every((id) => deliveredIds.has(id) || readIds.has(id))) {
    return 'delivered';
  }
  return 'sent';
}

/** Toggle a reaction: same emoji again removes it, a different emoji replaces
 *  the user's previous reaction (one reaction per user, WhatsApp-style). */
export function toggleReaction(
  reactions: { userId: string; emoji: string }[],
  userId: string,
  emoji: string,
): { userId: string; emoji: string }[] {
  const existing = reactions.find((r) => r.userId === userId);
  const without = reactions.filter((r) => r.userId !== userId);
  if (existing && existing.emoji === emoji) return without;
  return [...without, { userId, emoji }];
}

/** Short preview used in the conversation list. */
export function messagePreview(type: string, body: string | null | undefined): string {
  if (type === 'image') return body ? `📷 ${body}` : '📷 Photo';
  if (type === 'voice') return '🎤 Voice message';
  if (type === 'file') return '📎 File';
  const text = (body ?? '').trim();
  return text.length > 120 ? `${text.slice(0, 117)}…` : text;
}
