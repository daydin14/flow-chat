/**
 * In-memory presence registry: userId -> set of connected socket ids.
 * Single Railway instance, so no Redis adapter needed (spec section 5).
 */
const socketsByUser = new Map<string, Set<string>>();

export function addSocket(userId: string, socketId: string): boolean {
  const existing = socketsByUser.get(userId);
  if (existing) {
    existing.add(socketId);
    return false; // already online
  }
  socketsByUser.set(userId, new Set([socketId]));
  return true; // just came online
}

export function removeSocket(userId: string, socketId: string): boolean {
  const existing = socketsByUser.get(userId);
  if (!existing) return false;
  existing.delete(socketId);
  if (existing.size === 0) {
    socketsByUser.delete(userId);
    return true; // just went offline
  }
  return false;
}

export function isOnline(userId: string): boolean {
  return socketsByUser.has(userId);
}

export function onlineAmong(userIds: string[]): string[] {
  return userIds.filter((id) => socketsByUser.has(id));
}
