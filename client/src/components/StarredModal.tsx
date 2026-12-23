import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { formatListTime } from '../lib/format';
import { useChatStore } from '../stores/chatStore';
import { conversationTitle } from './ChatList';

interface StarredModalProps {
  onClose: () => void;
  onOpenConversation: (conversationId: string) => void;
}

/** Private list of the viewer's starred messages across all conversations. */
export function StarredModal({ onClose, onOpenConversation }: StarredModalProps) {
  const me = useChatStore((s) => s.me);
  const conversations = useChatStore((s) => s.conversations);
  const query = useQuery({ queryKey: ['starred'], queryFn: () => api.listStarred() });

  const preview = (type: string, body: string | null) =>
    type === 'image'
      ? '📷 Photo'
      : type === 'voice'
        ? '🎤 Voice message'
        : type === 'gif'
          ? 'GIF'
          : (body ?? '');

  return (
    <dialog className="modal modal-open">
      <div className="modal-box pop-in">
        <h3 className="text-xl font-bold tracking-tight">⭐ Starred messages</h3>
        <p className="text-xs opacity-60">Only you can see these.</p>
        <div className="mt-3 max-h-96 overflow-y-auto">
          {query.isLoading && <p className="py-4 text-sm opacity-60">Loading…</p>}
          {query.isError && (
            <div className="py-4">
              <p className="text-sm font-medium text-error">
                Couldn't load starred messages.
              </p>
              <button
                className="btn btn-outline btn-sm mt-2"
                onClick={() => void query.refetch()}
              >
                Try again
              </button>
            </div>
          )}
          {query.data?.messages.length === 0 && (
            <p className="py-4 text-sm opacity-60">
              No starred messages yet. Tap a message and choose Star to save it here.
            </p>
          )}
          {query.data?.messages.map((message) => {
            const conversation = conversations.find((c) => c.id === message.conversationId);
            const sender = conversation?.participants.find((p) => p.id === message.senderId);
            return (
              <button
                key={message.id}
                className="block w-full rounded-2xl px-3 py-2.5 text-left transition hover:bg-base-200/80"
                onClick={() => {
                  onOpenConversation(message.conversationId);
                  onClose();
                }}
              >
                <div className="flex items-baseline justify-between gap-2 text-xs opacity-60">
                  <span className="truncate font-semibold">
                    {sender?.displayName ?? 'Unknown'}
                    {conversation && me
                      ? ` · ${conversationTitle(conversation, me.id)}`
                      : ''}
                  </span>
                  <span className="shrink-0">{formatListTime(message.sentAt)}</span>
                </div>
                <div className="truncate text-sm">{preview(message.type, message.body)}</div>
              </button>
            );
          })}
        </div>
        <div className="modal-action">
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
