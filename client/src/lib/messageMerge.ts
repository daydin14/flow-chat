import type { ClientMessage, MessageDTO } from '../types';

/**
 * Reconciliation for optimistic sends.
 *
 * The server broadcasts `message:new` to the whole conversation room —
 * including the sender — and that broadcast DTO carries no clientTempId.
 * The ack (which does carry it) can arrive after the broadcast, so a naive
 * append renders the optimistic temp bubble AND the server bubble side by
 * side until the ack lands. These helpers make every arrival path
 * (broadcast, ack) collapse to exactly one bubble:
 *
 * - If the server message is already present, keep the list unchanged.
 * - If it matches one of my pending optimistic temps, replace that temp
 *   in place (preserving position).
 * - Otherwise append.
 */

function isPendingTempOf(message: ClientMessage, incoming: MessageDTO, meId: string | null): boolean {
  return (
    meId !== null &&
    incoming.senderId === meId &&
    message.status === 'sending' &&
    Boolean(message.clientTempId) &&
    message.senderId === meId &&
    message.type === incoming.type &&
    message.body === incoming.body &&
    message.mediaUrl === incoming.mediaUrl &&
    message.replyToId === incoming.replyToId
  );
}

/** Merge a server message arriving via broadcast into the local list. */
export function mergeIncomingMessage(
  existing: ClientMessage[],
  incoming: MessageDTO,
  meId: string | null,
): ClientMessage[] {
  if (existing.some((m) => m.id === incoming.id)) return existing;
  const tempIndex = existing.findIndex((m) => isPendingTempOf(m, incoming, meId));
  if (tempIndex === -1) return [...existing, incoming];
  const next = [...existing];
  next[tempIndex] = incoming;
  return next;
}

/** Merge the ack for an optimistic send (identified by clientTempId). */
export function mergeAckMessage(
  existing: ClientMessage[],
  clientTempId: string,
  incoming: MessageDTO,
): ClientMessage[] {
  const tempIndex = existing.findIndex((m) => m.clientTempId === clientTempId);
  const alreadyThere = existing.some((m) => m.id === incoming.id);
  if (alreadyThere) {
    // Broadcast won the race and already replaced the temp; just make sure
    // no temp copy survives.
    return tempIndex === -1
      ? existing
      : existing.filter((m) => m.clientTempId !== clientTempId);
  }
  if (tempIndex === -1) return [...existing, incoming];
  const next = [...existing];
  next[tempIndex] = incoming;
  return next;
}
