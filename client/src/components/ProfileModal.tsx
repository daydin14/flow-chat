import { useEffect, useState } from 'react';
import { signOut } from 'firebase/auth';
import { api, uploadImage } from '../lib/api';
import {
  canInstall,
  isStandalone,
  onInstallAvailabilityChange,
  promptInstall,
} from '../lib/pwa';
import {
  currentPushStatus,
  disablePush,
  enablePush,
  type PushStatus,
} from '../lib/push';
import { auth } from '../lib/firebase';
import { useChatStore } from '../stores/chatStore';
import { Avatar } from './Avatar';

interface ProfileModalProps {
  onClose: () => void;
}

export function ProfileModal({ onClose }: ProfileModalProps) {
  const me = useChatStore((s) => s.me);
  const setMe = useChatStore((s) => s.setMe);
  const [displayName, setDisplayName] = useState(me?.displayName ?? '');
  const [about, setAbout] = useState(me?.about ?? '');
  const [theme, setTheme] = useState(
    () => localStorage.getItem('flowchat-theme') ?? 'light',
  );
  const [busy, setBusy] = useState(false);
  const [pushStatus, setPushStatus] = useState<PushStatus | null>(null);
  const [installAvailable, setInstallAvailable] = useState(canInstall());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('flowchat-theme', theme);
  }, [theme]);

  useEffect(() => {
    let cancelled = false;
    currentPushStatus()
      .then((status) => {
        if (!cancelled) setPushStatus(status);
      })
      .catch(() => {
        if (!cancelled) setPushStatus('unsupported');
      });
    const off = onInstallAvailabilityChange(() => setInstallAvailable(canInstall()));
    return () => {
      cancelled = true;
      off();
    };
  }, []);

  if (!me) return null;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const { user } = await api.updateProfile({
        displayName: displayName.trim(),
        about: about.trim() || null,
      });
      setMe(user);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save profile');
    } finally {
      setBusy(false);
    }
  };

  const changeAvatar = async (file: File) => {
    setBusy(true);
    setError(null);
    try {
      const uploaded = await uploadImage(file);
      const { user } = await api.updateProfile({ avatarUrl: uploaded.url });
      setMe(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Avatar upload failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog className="modal modal-open">
      <div className="modal-box pop-in">
        <h3 className="text-xl font-bold tracking-tight">Your profile</h3>
        <div className="mt-4 flex items-center gap-4">
          <Avatar name={me.displayName} avatarUrl={me.avatarUrl} size="lg" />
          <label className="btn btn-outline btn-sm shadow-none">
            Change photo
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

        <label className="mt-4 block">
          <span className="mb-1 block text-sm font-medium">Display name</span>
          <input
            className="input w-full"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            maxLength={80}
          />
        </label>
        <label className="mt-3 block">
          <span className="mb-1 block text-sm font-medium">About</span>
          <input
            className="input w-full"
            value={about}
            onChange={(e) => setAbout(e.target.value)}
            placeholder="Hey there! I'm using Dave's Flow Chat"
            maxLength={200}
          />
        </label>
        <p className="mt-2 text-xs opacity-60">{me.email}</p>

        <div className="mt-4 flex items-center justify-between">
          <div>
            <span className="font-semibold">Notifications</span>
            <p className="text-xs opacity-60">
              {pushStatus === 'not-configured'
                ? 'Push is not configured on the server yet (VAPID keys unset).'
                : pushStatus === 'unsupported'
                  ? 'Not supported in this browser.'
                  : pushStatus === 'denied'
                    ? 'Blocked in browser settings — allow notifications to enable.'
                    : 'Get notified about new messages when you are away.'}
            </p>
          </div>
          <input
            type="checkbox"
            className="toggle toggle-primary"
            checked={pushStatus === 'subscribed'}
            disabled={
              busy ||
              pushStatus === null ||
              pushStatus === 'not-configured' ||
              pushStatus === 'unsupported' ||
              pushStatus === 'denied'
            }
            onChange={async (e) => {
              setBusy(true);
              setError(null);
              try {
                setPushStatus(e.target.checked ? await enablePush() : await disablePush());
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Could not update notifications');
              } finally {
                setBusy(false);
              }
            }}
          />
        </div>

        {installAvailable && !isStandalone() && (
          <button
            className="btn btn-outline btn-sm mt-4 w-full shadow-none"
            onClick={() => void promptInstall()}
          >
            📲 Install Flow Chat on this device
          </button>
        )}

        <div className="mt-4 flex items-center justify-between">
          <span className="font-semibold">Dark mode</span>
          <input
            type="checkbox"
            className="toggle toggle-primary"
            checked={theme === 'dark'}
            onChange={(e) => setTheme(e.target.checked ? 'dark' : 'light')}
          />
        </div>

        {error && <p className="mt-2 text-sm text-error">{error}</p>}

        <div className="modal-action">
          <button
            className="btn btn-ghost text-error"
            onClick={() => auth && signOut(auth)}
          >
            Sign out
          </button>
          <button className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy || !displayName.trim()} onClick={save}>
            Save
          </button>
        </div>
      </div>
      <form method="dialog" className="modal-backdrop">
        <button onClick={onClose}>close</button>
      </form>
    </dialog>
  );
}
