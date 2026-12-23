import { useState } from 'react';
import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
} from 'firebase/auth';
import { auth, firebaseConfigured } from '../lib/firebase';

export function Login() {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setBusy(false);
    }
  };

  const googleSignIn = () =>
    run(async () => {
      if (!auth) throw new Error('Firebase is not configured');
      await signInWithPopup(auth, new GoogleAuthProvider());
    });

  const emailSubmit = () =>
    run(async () => {
      if (!auth) throw new Error('Firebase is not configured');
      if (mode === 'signup') {
        const credential = await createUserWithEmailAndPassword(auth, email, password);
        if (name.trim()) await updateProfile(credential.user, { displayName: name.trim() });
      } else {
        await signInWithEmailAndPassword(auth, email, password);
      }
    });

  return (
    <div className="login-bg flex min-h-full items-center justify-center px-4 py-10">
      <div className="pop-in w-full max-w-sm rounded-[2rem] bg-base-100/90 p-8 shadow-2xl shadow-indigo-950/20 ring-1 ring-base-300/50 backdrop-blur">
        <div className="flex flex-col items-center text-center">
          <div className="flow-gradient flex h-[4.5rem] w-[4.5rem] items-center justify-center rounded-[1.5rem] text-4xl shadow-xl shadow-indigo-500/35">
            💬
          </div>
          <h1 className="mt-5 text-[1.7rem] leading-tight font-bold tracking-tight">
            Dave's <span className="flow-gradient-text">Flow Chat</span>
          </h1>
          <p className="mt-1.5 text-sm text-base-content/60">
            Real-time messaging, with Flow the AI assistant coming soon.
          </p>
        </div>

        {!firebaseConfigured && (
          <div className="alert alert-warning mt-5 rounded-2xl text-sm">
            Firebase isn't configured yet. Copy <code>client/.env.example</code> to{' '}
            <code>.env.local</code> and fill in your Firebase web config.
          </div>
        )}

        <button
          className="btn btn-outline mt-6 h-12 w-full shadow-none transition hover:bg-base-200/70"
          disabled={busy}
          onClick={googleSignIn}
        >
          Continue with Google
        </button>
        <div className="divider my-5 text-xs tracking-wide text-base-content/45 uppercase">
          or
        </div>

        <div className="flex flex-col gap-3">
          {mode === 'signup' && (
            <input
              className="input h-12 w-full !rounded-full px-5"
              placeholder="Your name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="name"
            />
          )}
          <input
            className="input h-12 w-full !rounded-full px-5"
            placeholder="Email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
          />
          <input
            className="input h-12 w-full !rounded-full px-5"
            placeholder="Password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            onKeyDown={(e) => e.key === 'Enter' && emailSubmit()}
          />
        </div>

        {error && (
          <p className="mt-3 rounded-2xl bg-error/10 px-4 py-2 text-sm font-medium text-error ring-1 ring-error/20">
            {error}
          </p>
        )}

        <button
          className="btn btn-primary mt-5 h-12 w-full text-base shadow-lg shadow-indigo-500/30 transition-transform hover:scale-[1.01] active:scale-[0.98]"
          disabled={busy || !email || !password}
          onClick={emailSubmit}
        >
          {busy ? (
            <span className="loading loading-spinner loading-sm" />
          ) : mode === 'signup' ? (
            'Create account'
          ) : (
            'Sign in'
          )}
        </button>
        <button
          className="btn btn-ghost btn-sm mt-2 w-full font-medium text-primary"
          onClick={() => setMode(mode === 'signin' ? 'signup' : 'signin')}
        >
          {mode === 'signin' ? 'New here? Create an account' : 'Already have an account? Sign in'}
        </button>
      </div>
    </div>
  );
}
