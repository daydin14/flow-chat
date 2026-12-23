import { useEffect, useState } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { api } from './lib/api';
import { auth } from './lib/firebase';
import { connectSocket, disconnectSocket } from './lib/socket';
import { useChatStore } from './stores/chatStore';
import { Chat } from './pages/Chat';
import { Login } from './pages/Login';

export default function App() {
  const [firebaseUser, setFirebaseUser] = useState<User | null | undefined>(undefined);
  const [ready, setReady] = useState(false);
  const setMe = useChatStore((s) => s.setMe);
  const setConversations = useChatStore((s) => s.setConversations);
  const setServerWaking = useChatStore((s) => s.setServerWaking);
  const reset = useChatStore((s) => s.reset);

  useEffect(() => {
    if (!auth) {
      setFirebaseUser(null);
      return;
    }
    return onAuthStateChanged(auth, setFirebaseUser);
  }, []);

  useEffect(() => {
    if (!firebaseUser) {
      setReady(false);
      disconnectSocket();
      reset();
      return;
    }

    let cancelled = false;
    (async () => {
      // Railway free tier sleeps when idle; show a banner if health is slow.
      const wakingTimer = setTimeout(() => !cancelled && setServerWaking(true), 2500);
      try {
        const { user } = await api.syncProfile(firebaseUser.displayName ?? undefined);
        if (cancelled) return;
        setMe(user);
        const token = await firebaseUser.getIdToken();
        connectSocket(token);
        const { conversations } = await api.listConversations();
        if (cancelled) return;
        setConversations(conversations);
        setReady(true);
      } catch (err) {
        console.error('Failed to initialize session', err);
      } finally {
        clearTimeout(wakingTimer);
        if (!cancelled) setServerWaking(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [firebaseUser, setMe, setConversations, setServerWaking, reset]);

  if (firebaseUser === undefined || (firebaseUser && !ready)) {
    return (
      <div className="flex h-full items-center justify-center">
        <span className="loading loading-spinner loading-lg" />
      </div>
    );
  }

  return (
    <Routes>
      <Route path="/login" element={firebaseUser ? <Navigate to="/" replace /> : <Login />} />
      <Route path="/" element={firebaseUser ? <Chat /> : <Navigate to="/login" replace />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
