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
    <div className="flex min-h-full items-center justify-center bg-base-200 px-4">
      <div className="card w-full max-w-sm bg-base-100 shadow-xl">
        <div className="card-body">
          <h1 className="text-center text-2xl font-bold">💬 Dave's Flow Chat</h1>
          <p className="text-center text-sm opacity-60">
            Real-time messaging, with Flow the AI assistant coming soon.
          </p>

          {!firebaseConfigured && (
            <div className="alert alert-warning text-sm">
              Firebase isn't configured yet. Copy <code>client/.env.example</code> to{' '}
              <code>.env.local</code> and fill in your Firebase web config.
            </div>
          )}

          <button className="btn btn-outline mt-4 w-full" disabled={busy} onClick={googleSignIn}>
            Continue with Google
          </button>
          <div className="divider">or</div>

          {mode === 'signup' && (
            <input
              className="input input-bordered w-full"
              placeholder="Your name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="name"
            />
          )}
          <input
            className="input input-bordered w-full"
            placeholder="Email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
          />
          <input
            className="input input-bordered w-full"
            placeholder="Password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            onKeyDown={(e) => e.key === 'Enter' && emailSubmit()}
          />

          {error && <p className="text-sm text-error">{error}</p>}

          <button
            className="btn btn-primary w-full"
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
            className="btn btn-ghost btn-sm w-full"
            onClick={() => setMode(mode === 'signin' ? 'signup' : 'signin')}
          >
            {mode === 'signin' ? 'New here? Create an account' : 'Already have an account? Sign in'}
          </button>
        </div>
      </div>
    </div>
  );
}
