import { auth } from './firebase';
import type {
  ConversationDTO,
  FlowActionItem,
  FlowTranslation,
  GifDTO,
  LinkPreviewDTO,
  MessageDTO,
  UserDTO,
} from '../types';

export const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ??
  'http://localhost:4000';

async function authHeaders(): Promise<Record<string, string>> {
  const user = auth?.currentUser;
  if (!user) throw new Error('Not signed in');
  const token = await user.getIdToken();
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: { ...(await authHeaders()), ...(init.headers ?? {}) },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `Request failed (${res.status})`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  async health(): Promise<boolean> {
    try {
      const res = await fetch(`${API_URL}/api/health`);
      return res.ok;
    } catch {
      return false;
    }
  },

  syncProfile(displayName?: string): Promise<{ user: UserDTO }> {
    return request('/api/auth/sync', {
      method: 'POST',
      body: JSON.stringify(displayName ? { displayName } : {}),
    });
  },

  searchUsers(q: string): Promise<{ users: UserDTO[] }> {
    return request(`/api/users/search?q=${encodeURIComponent(q)}`);
  },

  updateProfile(patch: {
    displayName?: string;
    about?: string | null;
    avatarUrl?: string | null;
  }): Promise<{ user: UserDTO }> {
    return request('/api/users/me', { method: 'PATCH', body: JSON.stringify(patch) });
  },

  listConversations(): Promise<{ conversations: ConversationDTO[] }> {
    return request('/api/conversations');
  },

  createDirect(otherUserId: string): Promise<{ conversation: ConversationDTO }> {
    return request('/api/conversations', {
      method: 'POST',
      body: JSON.stringify({ type: 'direct', otherUserId }),
    });
  },

  createGroup(name: string, participantIds: string[]): Promise<{ conversation: ConversationDTO }> {
    return request('/api/conversations', {
      method: 'POST',
      body: JSON.stringify({ type: 'group', name, participantIds }),
    });
  },

  listMessages(
    conversationId: string,
    cursor?: string,
  ): Promise<{ messages: MessageDTO[]; nextCursor: string | null }> {
    const params = new URLSearchParams({ limit: '50' });
    if (cursor) params.set('cursor', cursor);
    return request(`/api/conversations/${conversationId}/messages?${params}`);
  },

  signUpload(resourceType: 'image' | 'video' = 'image'): Promise<{
    cloudName: string;
    apiKey: string;
    timestamp: number;
    folder: string;
    signature: string;
    resourceType: 'image' | 'video';
  }> {
    return request('/api/uploads/sign', {
      method: 'POST',
      body: JSON.stringify({ resourceType }),
    });
  },

  /* ---------------- Phase 2 ---------------- */

  searchMessages(
    conversationId: string,
    q: string,
    cursor?: string,
  ): Promise<{ messages: MessageDTO[]; nextCursor: string | null }> {
    const params = new URLSearchParams({ q, limit: '20' });
    if (cursor) params.set('cursor', cursor);
    return request(`/api/conversations/${conversationId}/messages/search?${params}`);
  },

  listPinned(conversationId: string): Promise<{ messages: MessageDTO[] }> {
    return request(`/api/conversations/${conversationId}/pinned`);
  },

  listStarred(): Promise<{ messages: MessageDTO[] }> {
    return request('/api/messages/starred');
  },

  linkPreview(url: string): Promise<{ preview: LinkPreviewDTO }> {
    return request(`/api/link-preview?url=${encodeURIComponent(url)}`);
  },

  searchGifs(q: string): Promise<{ configured: boolean; results: GifDTO[] }> {
    return request(`/api/gifs/search?q=${encodeURIComponent(q)}`);
  },

  featuredGifs(): Promise<{ configured: boolean; results: GifDTO[] }> {
    return request('/api/gifs/featured');
  },

  updateGroup(
    conversationId: string,
    patch: { name?: string; avatarUrl?: string | null },
  ): Promise<{ conversation: ConversationDTO }> {
    return request(`/api/conversations/${conversationId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  addGroupMembers(
    conversationId: string,
    participantIds: string[],
  ): Promise<{ conversation: ConversationDTO }> {
    return request(`/api/conversations/${conversationId}/members`, {
      method: 'POST',
      body: JSON.stringify({ participantIds }),
    });
  },

  removeGroupMember(
    conversationId: string,
    userId: string,
  ): Promise<{ conversation: ConversationDTO }> {
    return request(`/api/conversations/${conversationId}/members/${userId}`, {
      method: 'DELETE',
    });
  },

  leaveGroup(conversationId: string): Promise<{ ok: boolean }> {
    return request(`/api/conversations/${conversationId}/leave`, { method: 'POST', body: '{}' });
  },

  vapidPublicKey(): Promise<{ configured: boolean; publicKey: string | null }> {
    return request('/api/push/vapid-public-key');
  },

  subscribePush(subscription: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
  }): Promise<{ ok: boolean }> {
    return request('/api/push/subscribe', {
      method: 'POST',
      body: JSON.stringify(subscription),
    });
  },

  unsubscribePush(endpoint: string): Promise<{ ok: boolean }> {
    return request('/api/push/subscribe', {
      method: 'DELETE',
      body: JSON.stringify({ endpoint }),
    });
  },

  /* ---------------- Phase 3: Flow AI ----------------
     Every call below is an explicit user action (button press / @Flow
     mention). Message content is never sent to the AI automatically. */

  aiStatus(): Promise<{ configured: boolean }> {
    return request('/api/ai/status');
  },

  aiSummarize(conversationId: string): Promise<{ summary: string; messageCount: number }> {
    return request('/api/ai/summarize', {
      method: 'POST',
      body: JSON.stringify({ conversationId }),
    });
  },

  aiSmartReplies(conversationId: string): Promise<{ replies: string[] }> {
    return request('/api/ai/smart-replies', {
      method: 'POST',
      body: JSON.stringify({ conversationId }),
    });
  },

  aiTranslate(messageId: string, targetLanguage?: string): Promise<FlowTranslation> {
    return request('/api/ai/translate', {
      method: 'POST',
      body: JSON.stringify({ messageId, targetLanguage }),
    });
  },

  aiActionItems(
    conversationId: string,
  ): Promise<{ items: FlowActionItem[]; messageCount: number }> {
    return request('/api/ai/action-items', {
      method: 'POST',
      body: JSON.stringify({ conversationId }),
    });
  },

  aiAsk(conversationId: string, question: string): Promise<{ answer: string }> {
    return request('/api/ai/ask', {
      method: 'POST',
      body: JSON.stringify({ conversationId, question }),
    });
  },
};

/** Uploads an image directly to Cloudinary with server-signed parameters.
 *  Throws the server's clear "media uploads are not configured" error when
 *  Cloudinary env vars are unset — callers surface it to the user. */
export async function uploadImage(
  file: File,
): Promise<{ url: string; width: number; height: number; sizeBytes: number }> {
  const signed = await api.signUpload('image');
  const form = new FormData();
  form.append('file', file);
  form.append('api_key', signed.apiKey);
  form.append('timestamp', String(signed.timestamp));
  form.append('folder', signed.folder);
  form.append('signature', signed.signature);

  const res = await fetch(`https://api.cloudinary.com/v1_1/${signed.cloudName}/image/upload`, {
    method: 'POST',
    body: form,
  });
  if (!res.ok) throw new Error('Image upload failed');
  const data = (await res.json()) as {
    secure_url: string;
    width: number;
    height: number;
    bytes: number;
  };
  return { url: data.secure_url, width: data.width, height: data.height, sizeBytes: data.bytes };
}

/**
 * Uploads a recorded voice note. Cloudinary stores audio under the "video"
 * resource type. Same graceful not-configured error as uploadImage.
 */
export async function uploadVoice(
  blob: Blob,
): Promise<{ url: string; sizeBytes: number; durationSec?: number }> {
  const signed = await api.signUpload('video');
  const form = new FormData();
  const ext = blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm';
  form.append('file', blob, `voice-note.${ext}`);
  form.append('api_key', signed.apiKey);
  form.append('timestamp', String(signed.timestamp));
  form.append('folder', signed.folder);
  form.append('signature', signed.signature);

  const res = await fetch(`https://api.cloudinary.com/v1_1/${signed.cloudName}/video/upload`, {
    method: 'POST',
    body: form,
  });
  if (!res.ok) throw new Error('Voice note upload failed');
  const data = (await res.json()) as {
    secure_url: string;
    bytes: number;
    duration?: number;
  };
  return { url: data.secure_url, sizeBytes: data.bytes, durationSec: data.duration };
}
