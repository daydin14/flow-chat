import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, uploadImage } from '../lib/api';
import { useChatStore } from '../stores/chatStore';
import type { ConversationDTO } from '../types';
import { Avatar } from './Avatar';

interface GroupSettingsModalProps {
  conversation: ConversationDTO;
  onClose: () => void;
}

/**
 * Group management: rename, avatar, add/remove members, leave.
 * Only the group creator (admin) sees remove buttons for other members.
 * Avatar upload degrades with a clear error when Cloudinary is unset.
 */
export function GroupSettingsModal({ conversation, onClose }: GroupSettingsModalProps) {
  const me = useChatStore((s) => s.me);
  const upsertConversation = useChatStore((s) => s.upsertConversation);
  const removeConversation = useChatStore((s) => s.removeConversation);
  const [name, setName] = useState(conversation.name ?? '');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isAdmin = me?.id === conversation.createdBy;
  const memberIds = new Set(conversation.participants.map((p) => p.id));

  const searchResults = useQuery({
    queryKey: ['user-search', search],
    queryFn: () => api.searchUsers(search),
    enabled: search.trim().length >= 2,
  });

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  const saveName = () =>
    run(async () => {
      const { conversation: updated } = await api.updateGroup(conversation.id, {
        name: name.trim(),
      });
      upsertConversation(updated);
    });

  const changeAvatar = (file: File) =>
    run(async () => {
      // uploadImage throws the server's "media uploads are not configured"
      // error when Cloudinary is unset; run() surfaces it below.
      const uploaded = await uploadImage(file);
      const { conversation: updated } = await api.updateGroup(conversation.id, {
        avatarUrl: uploaded.url,
      });
      upsertConversation(updated);
    });

  const addMember = (userId: string) =>
    run(async () => {
      const { conversation: updated } = await api.addGroupMembers(conversation.id, [userId]);
      upsertConversation(updated);
      setSearch('');
    });

  const removeMember = (userId: string, displayName: string) => {
    if (!window.confirm(`Remove ${displayName} from the group?`)) return;
    void run(async () => {
      const { conversation: updated } = await api.removeGroupMember(conversation.id, userId);
      upsertConversation(updated);
    });
  };

  const leave = () => {
    if (!window.confirm('Leave this group?')) return;
    void run(async () => {
      await api.leaveGroup(conversation.id);
      removeConversation(conversation.id);
      onClose();
    });
  };

  if (!me) return null;

  return (
    <dialog className="modal modal-open">
      <div className="modal-box max-h-[90vh] overflow-y-auto">
        <h3 className="text-lg font-bold">Group settings</h3>

        <div className="mt-4 flex items-center gap-4">
          <Avatar name={conversation.name ?? 'Group'} avatarUrl={conversation.avatarUrl} size="lg" />
          <label className="btn btn-outline btn-sm">
            Change group photo
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void changeAvatar(file);
                e.target.value = '';
              }}
            />
          </label>
        </div>

        <label className="form-control mt-4">
          <span className="label-text mb-1">Group name</span>
          <div className="flex gap-2">
            <input
              className="input input-bordered flex-1"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={80}
            />
            <button
              className="btn btn-primary"
              disabled={busy || !name.trim() || name.trim() === conversation.name}
              onClick={saveName}
            >
              Rename
            </button>
          </div>
        </label>

        <h4 className="mt-5 font-semibold">
          Members ({conversation.participants.length})
        </h4>
        <div className="mt-1">
          {conversation.participants.map((participant) => (
            <div key={participant.id} className="flex items-center gap-3 py-1.5">
              <Avatar name={participant.displayName} avatarUrl={participant.avatarUrl} size="sm" />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">
                  {participant.displayName}
                  {participant.id === me.id ? ' (you)' : ''}
                  {participant.id === conversation.createdBy ? (
                    <span className="badge badge-primary badge-xs ml-2">admin</span>
                  ) : null}
                </div>
                <div className="truncate text-xs opacity-60">{participant.email}</div>
              </div>
              {isAdmin && participant.id !== me.id && (
                <button
                  className="btn btn-ghost btn-xs text-error"
                  disabled={busy}
                  onClick={() => removeMember(participant.id, participant.displayName)}
                >
                  Remove
                </button>
              )}
            </div>
          ))}
        </div>

        <h4 className="mt-5 font-semibold">Add members</h4>
        <input
          className="input input-bordered mt-1 w-full"
          placeholder="Search by name or email…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div className="mt-1 max-h-40 overflow-y-auto">
          {searchResults.data?.users
            .filter((user) => !memberIds.has(user.id))
            .map((user) => (
              <button
                key={user.id}
                className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-base-200"
                disabled={busy}
                onClick={() => void addMember(user.id)}
              >
                <Avatar name={user.displayName} avatarUrl={user.avatarUrl} size="sm" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{user.displayName}</div>
                  <div className="truncate text-xs opacity-60">{user.email}</div>
                </div>
                <span className="btn btn-ghost btn-xs">Add</span>
              </button>
            ))}
        </div>

        {error && <p className="mt-3 text-sm text-error">{error}</p>}

        <div className="modal-action">
          <button className="btn btn-ghost text-error" disabled={busy} onClick={leave}>
            Leave group
          </button>
          <button className="btn btn-ghost" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
      <form method="dialog" className="modal-backdrop">
        <button onClick={onClose}>close</button>
      </form>
    </dialog>
  );
}
