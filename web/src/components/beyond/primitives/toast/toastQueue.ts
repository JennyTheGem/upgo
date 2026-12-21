// The toast queue. A plain module store, so toast.success() works from anywhere,
// not only from components. One ToastHost renders it, mounted by BeyondProvider
// or by the app itself.

export type ToastVariant = "success" | "error" | "info" | "warning" | "loading";

export type ToastOptions = {
    /** Milliseconds on screen. 0 or Infinity stays until dismissed. Defaults to the host's duration for the variant. */
    duration?: number;
    /** Runs once, then the toast closes. Without actionLabel a press on the toast runs it. */
    action?: () => void;
    /** Shows a button for the action. The button is then the only way to run it. */
    actionLabel?: string;
    /** A repeat with the same key replaces the toast already queued or on screen in its place, announced again with a fresh timer, instead of stacking. */
    key?: string;
};

export type ToastEntry = ToastOptions & {
    id: string;
    variant: ToastVariant;
    message: string;
};

/** How long each variant stays, in ms. Errors stay longest, they take longest to read and act on. Loading stays until it is updated. */
export const TOAST_DURATIONS: Record<ToastVariant, number> = {
    success: 4000,
    info: 4000,
    warning: 5000,
    error: 6000,
    loading: 0,
};

export type ToastUpdate = ToastOptions & { variant?: ToastVariant; message?: string };

export type ToastPromiseMessages<T> = {
    loading: string;
    success: string | ((value: T) => string);
    error: string | ((reason: unknown) => string);
};

// Newest first: the first entry is the one on screen.
let toasts: readonly ToastEntry[] = [];
let nextId = 0;
let hosts = 0;
let warned = false;
const listeners = new Set<() => void>();

const set = (next: readonly ToastEntry[]) => {
    toasts = next;
    listeners.forEach((listener) => listener());
};

export const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};

export const getToasts = () => toasts;

/** Counts mounted hosts, so a toast with nowhere to show warns in dev. Returns the unregister. */
export function registerHost(): () => void {
    hosts++;
    return () => {
        hosts--;
    };
}

function push(variant: ToastVariant, message: string, options: ToastOptions = {}): string {
    if (import.meta.env.DEV && hosts === 0 && !warned) {
        warned = true;
        console.warn("[toast] no ToastHost is mounted, so toasts are queued but not shown.");
    }
    const same = options.key === undefined ? undefined : toasts.find((t) => t.key === options.key);
    if (same) {
        // Replaced, not merged: an action the repeat leaves out must not stay on it.
        set(toasts.map((t) => (t === same ? { ...options, id: same.id, variant, message } : t)));
        return same.id;
    }
    const id = `toast-${++nextId}`;
    // The newest always shows; whatever was on screen waits its turn.
    set([{ ...options, id, variant, message }, ...toasts]);
    return id;
}

/** Changes a toast in place. It is announced again and gets its full time. False when it is gone. */
function update(id: string, patch: ToastUpdate): boolean {
    if (!toasts.some((t) => t.id === id)) return false;
    set(toasts.map((t) => (t.id === id ? { ...t, ...patch } : t)));
    return true;
}

/**
 * A loading toast that turns into success or error when the promise settles. Returns the
 * promise, so it can be awaited. An outcome whose toast was closed meanwhile shows anew.
 */
function promise<T>(work: Promise<T>, messages: ToastPromiseMessages<T>, options: ToastOptions = {}): Promise<T> {
    const id = push("loading", messages.loading, { ...options, duration: 0 });
    const settle = (variant: "success" | "error", message: string) => {
        if (!update(id, { variant, message, duration: options.duration })) push(variant, message, options);
    };
    work.then(
        (value) => settle("success", typeof messages.success === "function" ? messages.success(value) : messages.success),
        (reason: unknown) => settle("error", typeof messages.error === "function" ? messages.error(reason) : messages.error),
    );
    return work;
}

export const toast = {
    push,
    update,
    promise,
    success: (message: string, options?: ToastOptions) => push("success", message, options),
    error: (message: string, options?: ToastOptions) => push("error", message, options),
    info: (message: string, options?: ToastOptions) => push("info", message, options),
    warning: (message: string, options?: ToastOptions) => push("warning", message, options),
    loading: (message: string, options?: ToastOptions) => push("loading", message, options),
    dismiss: (id: string) => {
        if (toasts.some((t) => t.id === id)) set(toasts.filter((t) => t.id !== id));
    },
    clear: () => {
        if (toasts.length) set([]);
    },
};
