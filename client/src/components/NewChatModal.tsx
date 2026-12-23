import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useChatStore } from '../stores/chatStore';
import type { UserDTO } from '../types';
import { Avatar } from './Avatar';

interface NewChatModalProps {
  onClose: () => void;
  onOpened: (conversationId: string) => void;
}

export function NewChatModal({ onClose, onOpened }: NewChatModalProps) {
  const upsertConversation = useChatStore((s) => s.upsertConversation);
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<'direct' | 'group'>('direct');
  const [groupName, setGroupName] = useState('');
  const [selected, setSelected] = useState<UserDTO[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const search = useQuery({
    queryKey: ['user-search', query],
    queryFn: () => api.searchUsers(query),
    enabled: query.trim().length >= 2,
  });

  const openDirect = async (user: UserDTO) => {
    setBusy(true);
    setError(null);
    try {
      const { conversation } = await api.createDirect(user.id);
      upsertConversation(conversation);
      onOpened(conversation.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start chat');
    } finally {
      setBusy(false);
    }
  };

  const createGroup = async () => {
    if (!groupName.trim() || selected.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const { conversation } = await api.createGroup(
        groupName.trim(),
        selected.map((u) => u.id),
      );
      upsertConversation(conversation);
      onOpened(conversation.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create group');
    } finally {
      setBusy(false);
    }
  };

  const toggleSelected = (user: UserDTO) =>
    setSelected((prev) =>
      prev.some((u) => u.id === user.id) ? prev.filter((u) => u.id !== user.id) : [...prev, user],
    );

  return (
    <dialog className="modal modal-open">
      <div className="modal-box pop-in">
        <h3 className="text-xl font-bold tracking-tight">New chat</h3>
        <div className="tabs tabs-box my-4 w-full">
          <button
            className={`tab ${mode === 'direct' ? 'tab-active' : ''}`}
            onClick={() => setMode('direct')}
          >
            Direct message
          </button>
          <button
            className={`tab ${mode === 'group' ? 'tab-active' : ''}`}
            onClick={() => setMode('group')}
          >
            New group
          </button>
        </div>

        {mode === 'group' && (
          <input
            className="input mb-3 w-full"
            placeholder="Group name"
            value={groupName}
            onChange={(e) => setGroupName(e.target.value)}
            maxLength={80}
          />
        )}

        <input
          className="input w-full"
          placeholder="Search by name or email…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          autoFocus
        />

        {mode === 'group' && selected.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {selected.map((user) => (
              <button
                key={user.id}
                className="flow-gradient flex items-center gap-1 rounded-full px-3 py-1 text-sm font-medium text-white shadow-sm transition hover:opacity-90"
                onClick={() => toggleSelected(user)}
              >
                {user.displayName} ✕
              </button>
            ))}
          </div>
        )}

        <div className="mt-3 max-h-64 overflow-y-auto">
          {search.isFetching && <p className="py-2 text-sm opacity-60">Searching…</p>}
          {search.data?.users.map((user) => (
            <button
              key={user.id}
              className="flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition hover:bg-base-200/80"
              disabled={busy}
              onClick={() => (mode === 'direct' ? openDirect(user) : toggleSelected(user))}
            >
              <Avatar name={user.displayName} avatarUrl={user.avatarUrl} size="sm" />
              <div className="min-w-0 flex-1">
                <div className="truncate font-semibold">{user.displayName}</div>
                <div className="truncate text-xs opacity-60">{user.email}</div>
              </div>
              {mode === 'group' && selected.some((u) => u.id === user.id) && (
                <span className="flow-gradient flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white">
                  ✓
                </span>
              )}
            </button>
          ))}
          {query.trim().length >= 2 && search.data && search.data.users.length === 0 && (
            <p className="py-2 text-sm opacity-60">
              No one found. They need a Dave's Flow Chat account first.
            </p>
          )}
        </div>

        {error && <p className="mt-2 text-sm text-error">{error}</p>}

        <div className="modal-action">
          <button className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          {mode === 'group' && (
            <button
              className="btn btn-primary"
              disabled={busy || !groupName.trim() || selected.length === 0}
              onClick={createGroup}
            >
              Create group
            </button>
          )}
        </div>
      </div>
      <form method="dialog" className="modal-backdrop">
        <button onClick={onClose}>close</button>
      </form>
    </dialog>
  );
}
