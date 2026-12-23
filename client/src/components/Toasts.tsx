import { useToastStore } from '../stores/toastStore';

/** Fixed toast stack (DaisyUI toast + alert styling), auto-dismissing. */
export function Toasts() {
  const toasts = useToastStore((s) => s.toasts);
  const dismissToast = useToastStore((s) => s.dismissToast);
  if (toasts.length === 0) return null;
  return (
    <div className="toast toast-bottom toast-center z-50 w-full max-w-md px-4">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role="alert"
          className="alert pop-in border-error/30 bg-error/95 text-error-content shadow-lg"
        >
          <span className="text-sm font-medium">{toast.message}</span>
          <button
            className="btn btn-ghost btn-circle btn-xs"
            onClick={() => dismissToast(toast.id)}
            aria-label="Dismiss"
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}
