import { create } from 'zustand';

export interface Toast {
  id: number;
  message: string;
}

interface ToastState {
  toasts: Toast[];
  showToast: (message: string) => void;
  dismissToast: (id: number) => void;
}

let nextId = 1;

/** Lightweight toast surface so failed actions never fail silently. */
export const useToastStore = create<ToastState>((set, get) => ({
  toasts: [],
  showToast: (message) => {
    const id = nextId++;
    // Avoid stacking duplicates of the same message.
    if (get().toasts.some((t) => t.message === message)) return;
    set((state) => ({ toasts: [...state.toasts.slice(-2), { id, message }] }));
    setTimeout(() => get().dismissToast(id), 4500);
  },
  dismissToast: (id) =>
    set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) })),
}));

/** Convenience for non-component code and catch handlers. */
export function toastError(message: string) {
  useToastStore.getState().showToast(message);
}
