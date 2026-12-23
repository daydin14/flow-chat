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
  type?: string;
}

/** Unread = sent by someone else, not yet read by this user, and neither a
 *  system notice nor deleted. Mirrors unreadCountFor in chatService. */
export function countUnread(messages: ReadableMessage[], userId: string): number {
  return messages.filter(
    (m) =>
      m.senderId !== userId &&
      m.type !== 'system' &&
      !m.deletedAt &&
      !m.readBy.some((r) => r.userId === userId),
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
  if (type === 'gif') return 'GIF';
  if (type === 'file') return '📎 File';
  if (type === 'flow') {
    const t = (body ?? '').trim();
    return t.length > 114 ? `✨ ${t.slice(0, 111)}…` : `✨ ${t}`;
  }
  const text = (body ?? '').trim();
  return text.length > 120 ? `${text.slice(0, 117)}…` : text;
}

/* ------------------------------------------------------------------ */
/* Phase 2 pure logic                                                  */
/* ------------------------------------------------------------------ */

/** Escapes a user query so it can be embedded in a RegExp literally. */
export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Builds the Mongo filter for in-conversation message search: literal,
 * case-insensitive substring match on body, excluding soft-deleted and
 * system messages. Cursor is a sentAt ISO string (search walks newest →
 * oldest, same direction as history pagination).
 */
export function buildSearchFilter(
  conversationId: string,
  query: string,
  cursor?: string,
): Record<string, unknown> {
  const filter: Record<string, unknown> = {
    conversationId,
    type: { $ne: 'system' },
    deletedAt: null,
    body: { $regex: escapeRegExp(query.trim()), $options: 'i' },
  };
  if (cursor) filter.sentAt = { $lt: new Date(cursor) };
  return filter;
}

export interface PinnableMessage {
  pinnedAt: Date | null;
  pinnedBy: string | null;
  deletedAt?: Date | null;
}

/** Pin/unpin state transition. Pinning an already-pinned message keeps the
 *  original pin (idempotent); deleted messages cannot be pinned. */
export function applyPin(
  message: PinnableMessage,
  userId: string,
  pinned: boolean,
  at: Date,
): { pinnedAt: Date | null; pinnedBy: string | null } {
  if (!pinned) return { pinnedAt: null, pinnedBy: null };
  if (message.deletedAt) throw new Error('A deleted message cannot be pinned');
  if (message.pinnedAt) return { pinnedAt: message.pinnedAt, pinnedBy: message.pinnedBy };
  return { pinnedAt: at, pinnedBy: userId };
}

/** Star/unstar: returns the new starredBy list. Idempotent both ways. */
export function applyStar(starredBy: string[], userId: string, starred: boolean): string[] {
  const has = starredBy.includes(userId);
  if (starred && !has) return [...starredBy, userId];
  if (!starred && has) return starredBy.filter((id) => id !== userId);
  return starredBy;
}

/* --- Group management permissions --- */

export interface GroupLike {
  type: 'direct' | 'group';
  createdBy: string;
  participantIds: string[];
}

/** Only the group creator (admin) may remove other members. Anyone may
 *  remove themselves (leave). Direct chats have no member management. */
export function canRemoveMember(
  group: GroupLike,
  actorId: string,
  targetId: string,
): boolean {
  if (group.type !== 'group') return false;
  if (!group.participantIds.includes(actorId)) return false;
  if (!group.participantIds.includes(targetId)) return false;
  if (actorId === targetId) return true; // leaving
  return group.createdBy === actorId;
}

/** Any participant may rename / re-avatar / add members to a group
 *  (WhatsApp-style); direct chats cannot be managed this way. */
export function canManageGroup(group: GroupLike, actorId: string): boolean {
  return group.type === 'group' && group.participantIds.includes(actorId);
}

/* --- Link preview SSRF protection --- */

/** True for loopback / private / link-local / reserved IP addresses that a
 *  server-side fetch must never reach. Handles IPv4, IPv6, and
 *  IPv4-mapped IPv6 forms. */
export function isPrivateIp(ip: string): boolean {
  const addr = ip.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (addr === '::1' || addr === '::') return true;
  if (addr.startsWith('::ffff:')) {
    const rest = addr.slice('::ffff:'.length);
    // URL parsers normalize ::ffff:127.0.0.1 to ::ffff:7f00:1 — decode both.
    const hex = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(rest);
    if (hex) {
      const hi = parseInt(hex[1], 16);
      const lo = parseInt(hex[2], 16);
      return isPrivateIp(`${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`);
    }
    return isPrivateIp(rest);
  }
  if (addr.includes(':')) {
    // IPv6: fe80::/10 link-local, fc00::/7 unique-local
    const first = parseInt(addr.split(':')[0] || '0', 16);
    if (Number.isNaN(first)) return true;
    if ((first & 0xffc0) === 0xfe80) return true;
    if ((first & 0xfe00) === 0xfc00) return true;
    return false;
  }
  const parts = addr.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true; // unparseable -> treat as unsafe
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 169 && b === 254) return true; // link-local incl. cloud metadata
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT shared space
  if (a >= 224) return true; // multicast / reserved
  return false;
}

const BLOCKED_HOSTNAMES = new Set(['localhost']);

/**
 * Validates a user-supplied URL for server-side fetching. Returns the parsed
 * URL or throws. Only http/https, no credentials, no localhost / .local /
 * private-IP literal hosts. (DNS results are checked separately at fetch
 * time in the link-preview service.)
 */
export function validatePreviewUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('Invalid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Only http and https URLs can be previewed');
  }
  if (url.username || url.password) throw new Error('URLs with credentials are not allowed');
  const host = url.hostname.toLowerCase();
  if (!host || BLOCKED_HOSTNAMES.has(host) || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('This host cannot be previewed');
  }
  // IP-literal hosts must be public.
  if (/^[\d.]+$/.test(host) || host.includes(':')) {
    if (isPrivateIp(host)) throw new Error('This host cannot be previewed');
  }
  return url;
}

/** Extracts Open Graph / Twitter-card / <title> metadata from HTML.
 *  Pure string parsing (no DOM dependency), tolerant of attribute order. */
export function extractOgTags(
  html: string,
  baseUrl: string,
): { title: string | null; description: string | null; imageUrl: string | null; siteName: string | null } {
  const meta = new Map<string, string>();
  const metaTag = /<meta\s+[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = metaTag.exec(html)) !== null) {
    const tag = match[0];
    const key =
      /\b(?:property|name)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase();
    const content = /\bcontent\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1];
    if (key && content !== undefined && !meta.has(key)) meta.set(key, decodeEntities(content));
  }
  const titleTag = /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1];
  const pick = (...keys: string[]): string | null => {
    for (const key of keys) {
      const value = meta.get(key)?.trim();
      if (value) return value;
    }
    return null;
  };
  const rawImage = pick('og:image', 'og:image:url', 'twitter:image', 'twitter:image:src');
  let imageUrl: string | null = null;
  if (rawImage) {
    try {
      const resolved = new URL(rawImage, baseUrl);
      if (resolved.protocol === 'http:' || resolved.protocol === 'https:') {
        imageUrl = resolved.toString();
      }
    } catch {
      imageUrl = null;
    }
  }
  return {
    title: pick('og:title', 'twitter:title') ?? (titleTag ? decodeEntities(titleTag).trim() || null : null),
    description: pick('og:description', 'twitter:description', 'description'),
    imageUrl,
    siteName: pick('og:site_name'),
  };
}

function decodeEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'");
}
