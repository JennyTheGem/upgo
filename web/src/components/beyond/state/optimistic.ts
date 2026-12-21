import { useEffect, useRef, useState } from "react";

import { announce } from "./announce";
import { STATUS_DWELL, isPromise } from "./status";

export type OptimisticValue<T, K> = {
    /** The newest change while its save runs, else the live value. */
    shown: T;
    /** The key of the newest change that failed, until the error dwell ends. */
    failed: { key: K | undefined } | null;
    /** The newest change is still saving. */
    saving: boolean;
    /**
     * Shows `next` at once and runs `save`. `saved` gets each value that saved, never an older one after a newer.
     * `back` runs when this change fails while still the newest, just before the live value shows again.
     */
    run: (next: T, save: () => unknown, key?: K, saved?: (value: T) => void, back?: () => void) => void;
};

// Only the newest change decides what shows, so an older reply never undoes it.
// A failure goes back to the live value, marks its key and is announced.
export function useOptimisticValue<T, K = undefined>(live: T, errorLabel: string): OptimisticValue<T, K> {
    const [pending, setPending] = useState<{ value: T } | null>(null);
    const [failed, setFailed] = useState<{ key: K | undefined } | null>(null);
    const latest = useRef(0);
    const savedAt = useRef(0);
    const alive = useRef(true);
    useEffect(() => {
        alive.current = true;
        return () => void (alive.current = false);
    }, []);
    useEffect(() => {
        if (!failed) return;
        const timer = window.setTimeout(() => setFailed(null), STATUS_DWELL.error);
        return () => window.clearTimeout(timer);
    }, [failed]);

    const run: OptimisticValue<T, K>["run"] = (next, save, key, saved, back) => {
        const id = ++latest.current;
        setFailed(null);
        let result: unknown;
        try {
            result = save();
        } catch (err) {
            result = Promise.reject(err);
        }
        const settle = (ok: boolean) => {
            if (!alive.current) return;
            if (ok && id > savedAt.current) {
                savedAt.current = id;
                saved?.(next);
            }
            if (id !== latest.current) return;
            if (!ok) back?.();
            setPending(null);
            if (ok) return;
            setFailed({ key });
            if (errorLabel) announce(errorLabel);
        };
        if (!isPromise(result)) return settle(true);
        setPending({ value: next });
        result.then(() => settle(true), () => settle(false));
    };

    return { shown: pending ? pending.value : live, failed, saving: pending !== null, run };
}

export type OptimisticKeys<V> = {
    /** The newest change per key while its save runs. */
    pending: Readonly<Record<string, V>>;
    /** The key whose newest change failed, until the error dwell ends. */
    failed: string | null;
    /** As useOptimisticValue's run, for one key: keys save, win and fail on their own. */
    run: (key: string, next: V, save: () => unknown, saved?: (value: V) => void, back?: () => void) => void;
};

/** useOptimisticValue for many independent values, as reactions or a row of toggles. A failure rolls back only its key. */
export function useOptimisticKeys<V>(errorLabel: string): OptimisticKeys<V> {
    const [pending, setPending] = useState<Record<string, V>>({});
    const [failed, setFailed] = useState<string | null>(null);
    const seq = useRef(0);
    const latest = useRef(new Map<string, number>());
    const savedAt = useRef(new Map<string, number>());
    const alive = useRef(true);
    useEffect(() => {
        alive.current = true;
        return () => void (alive.current = false);
    }, []);
    useEffect(() => {
        if (failed === null) return;
        const timer = window.setTimeout(() => setFailed(null), STATUS_DWELL.error);
        return () => window.clearTimeout(timer);
    }, [failed]);

    const run: OptimisticKeys<V>["run"] = (key, next, save, saved, back) => {
        const id = ++seq.current;
        latest.current.set(key, id);
        setFailed((f) => (f === key ? null : f));
        let result: unknown;
        try {
            result = save();
        } catch (err) {
            result = Promise.reject(err);
        }
        const settle = (ok: boolean) => {
            if (!alive.current) return;
            if (ok && id > (savedAt.current.get(key) ?? 0)) {
                savedAt.current.set(key, id);
                saved?.(next);
            }
            if (latest.current.get(key) !== id) return;
            if (!ok) back?.();
            setPending(({ [key]: _, ...others }) => others);
            if (ok) return;
            setFailed(key);
            if (errorLabel) announce(errorLabel);
        };
        if (!isPromise(result)) return settle(true);
        setPending((p) => ({ ...p, [key]: next }));
        result.then(() => settle(true), () => settle(false));
    };

    return { pending, failed, run };
}
