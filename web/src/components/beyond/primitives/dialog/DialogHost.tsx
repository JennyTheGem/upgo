import { Fragment, useEffect, useSyncExternalStore, type ReactElement } from "react";

import { isPromise } from "../../state/status";
import DialogAlert, { safeAction, type AskOptions } from "./DialogAlert";
import { confirmActions, type ConfirmOptions } from "./DialogConfirm";
import DialogPrompt, { type PromptOptions } from "./DialogPrompt";

// The promise forms of the dialogs. One host renders whatever was asked last,
// one question at a time. BeyondProvider mounts it; without one, mount DialogHost once.

type Request = { id: number; cancel: () => void; render: (open: boolean) => ReactElement };
type State = { open: boolean; request: Request | null };

let state: State = { open: false, request: null };
let hosts = 0;
let nextId = 0;
const listeners = new Set<() => void>();

const set = (next: State) => {
    state = next;
    listeners.forEach((listener) => listener());
};
const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
};

const unhosted = (name: string, fallback: string) => {
    if (hosts > 0) return false;
    if (import.meta.env.DEV) console.warn(`[${name}] no DialogHost is mounted, ${fallback}.`);
    return true;
};

// `answer` resolves the caller's promise and closes the dialog, once `work` succeeds.
type Answer<T> = (value: T, work?: unknown) => void | Promise<unknown>;

function enqueue<T>(cancelValue: T, render: (open: boolean, answer: Answer<T>) => ReactElement): Promise<T> {
    // A stale question gets its cancel answer rather than hanging its caller.
    if (state.open) state.request?.cancel();
    return new Promise<T>((resolve) => {
        const settle = (value: T) => {
            resolve(value);
            if (state.request === request) set({ open: false, request });
        };
        const answer: Answer<T> = (value, work) => (isPromise(work) ? work.then(() => settle(value)) : settle(value));
        const request: Request = { id: ++nextId, cancel: () => resolve(cancelValue), render: (open) => render(open, answer) };
        set({ open: true, request });
    });
}

/**
 * Ask the user and resolve the value of the answer they picked. With an async
 * `onAnswer` it resolves only once that succeeds. A newer question resolves this
 * one with its safe answer.
 *
 * Without a mounted DialogHost it resolves the safe answer without asking: the
 * browser's own confirm cannot show the answers' labels.
 */
export function ask<V extends string>({ onAnswer, ...options }: AskOptions<V>): Promise<V> {
    const safe = safeAction(options.actions).value;
    if (unhosted("ask", "resolving the safe answer")) return Promise.resolve(safe);
    return enqueue<V>(safe, (open, answer) => (
        <DialogAlert {...options} open={open} onAnswer={(value) => answer(value, onAnswer?.(value))} />
    ));
}

/**
 * Ask the user, resolve true on confirm and false on cancel. With an async
 * `onConfirm` it resolves true only once that succeeds.
 *
 * Without a mounted DialogHost it falls back to the browser's own confirm.
 */
export function confirm({ confirmLabel, cancelLabel, destructive, onConfirm, ...options }: ConfirmOptions): Promise<boolean> {
    if (unhosted("confirm", "falling back to window.confirm")) return Promise.resolve(window.confirm(options.title));
    return ask({
        ...options,
        actions: confirmActions({ confirmLabel, cancelLabel, destructive }),
        dismiss: "cancel",
        onAnswer: (value) => (value === "confirm" ? onConfirm?.() : undefined),
    }).then((value) => value === "confirm");
}

/**
 * Ask the user for one value, resolve it on submit and null on cancel. With an
 * async `onSubmit` it resolves only once that succeeds.
 *
 * Without a mounted DialogHost it falls back to the browser's own prompt.
 */
export function prompt({ onSubmit, ...options }: PromptOptions): Promise<string | null> {
    if (unhosted("prompt", "falling back to window.prompt")) return Promise.resolve(window.prompt(options.title, options.defaultValue));
    return enqueue<string | null>(null, (open, answer) => (
        <DialogPrompt {...options} open={open} onCancel={() => answer(null)} onSubmit={(value) => answer(value, onSubmit?.(value))} />
    ));
}

/** Renders confirm(), ask() and prompt() requests. Mount once, near the root. */
export function DialogHost() {
    const { open, request } = useSyncExternalStore(subscribe, () => state, () => state);

    useEffect(() => {
        hosts++;
        return () => {
            // The last host to go answers its open question, so no caller waits forever.
            if (--hosts > 0 || !state.request) return;
            if (state.open) state.request.cancel();
            set({ open: false, request: null });
        };
    }, []);

    // The last request stays rendered while the dialog animates out.
    if (!request) return null;
    // A fresh dialog per question, so one's value and error never show on the next.
    return <Fragment key={request.id}>{request.render(open)}</Fragment>;
}
