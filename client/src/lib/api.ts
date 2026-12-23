import { auth } from './firebase';
import type { ConversationDTO, MessageDTO, UserDTO } from '../types';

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

  signUpload(): Promise<{
    cloudName: string;
    apiKey: string;
    timestamp: number;
    folder: string;
    signature: string;
  }> {
    return request('/api/uploads/sign', { method: 'POST', body: '{}' });
  },
};

/** Uploads an image directly to Cloudinary with server-signed parameters. */
export async function uploadImage(
  file: File,
): Promise<{ url: string; width: number; height: number; sizeBytes: number }> {
  const signed = await api.signUpload();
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
