import { useState } from 'react';
import { ChatList } from '../components/ChatList';
import { ChatWindow } from '../components/ChatWindow';
import { NewChatModal } from '../components/NewChatModal';
import { ProfileModal } from '../components/ProfileModal';
import { StarredModal } from '../components/StarredModal';
import { Toasts } from '../components/Toasts';
import { useChatStore } from '../stores/chatStore';

export function Chat() {
  const conversations = useChatStore((s) => s.conversations);
  const activeId = useChatStore((s) => s.activeConversationId);
  const setActiveConversation = useChatStore((s) => s.setActiveConversation);
  const serverWaking = useChatStore((s) => s.serverWaking);
  const [showNewChat, setShowNewChat] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showStarred, setShowStarred] = useState(false);

  const activeConversation = conversations.find((c) => c.id === activeId);

  return (
    <div className="flex h-full flex-col">
      {serverWaking && (
        <div className="bg-warning/90 px-4 py-2 text-center text-sm font-medium text-warning-content backdrop-blur">
          <span className="loading loading-spinner loading-xs mr-2" />
          Waking up the server (free tier cold start) — hang tight…
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <aside
          className={`w-full shrink-0 shadow-[1px_0_0_0] shadow-base-300/50 md:w-[22rem] ${
            activeConversation ? 'hidden md:block' : 'block'
          }`}
        >
          <ChatList
            onSelect={setActiveConversation}
            onNewChat={() => setShowNewChat(true)}
            onProfile={() => setShowProfile(true)}
            onStarred={() => setShowStarred(true)}
          />
        </aside>
        <main className={`min-w-0 flex-1 ${activeConversation ? 'block' : 'hidden md:block'}`}>
          {activeConversation ? (
            <ChatWindow
              key={activeConversation.id}
              conversation={activeConversation}
              onBack={() => setActiveConversation(null)}
            />
          ) : (
            <div className="chat-bg flex h-full items-center justify-center p-8 text-center">
              <div className="pop-in flex flex-col items-center">
                <div className="flow-gradient flex h-20 w-20 items-center justify-center rounded-[1.6rem] text-4xl shadow-xl shadow-indigo-500/30">
                  💬
                </div>
                <p className="mt-5 text-lg font-bold">Dave's Flow Chat</p>
                <p className="mt-1 max-w-xs text-sm text-base-content/55">
                  Pick a conversation, or start a new one.
                </p>
              </div>
            </div>
          )}
        </main>
      </div>

      <Toasts />
      {showNewChat && (
        <NewChatModal
          onClose={() => setShowNewChat(false)}
          onOpened={(id) => setActiveConversation(id)}
        />
      )}
      {showProfile && <ProfileModal onClose={() => setShowProfile(false)} />}
      {showStarred && (
        <StarredModal
          onClose={() => setShowStarred(false)}
          onOpenConversation={setActiveConversation}
        />
      )}
    </div>
  );
}
