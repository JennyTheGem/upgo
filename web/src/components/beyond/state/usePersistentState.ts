import { useCallback, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type SetStateAction } from "react";

export type PersistentStateOptions<T> = {
    /** Whether a parsed value may be used. Default: the same kind as the default value (typeof, array or not), anything when the default is null. */
    validate?: (value: unknown) => boolean;
    /** The Web Storage area. Default "local". */
    storage?: "local" | "session";
    /** Value to stored string. Default JSON.stringify. */
    serialize?: (value: T) => string;
    /** Stored string to value, checked by `validate` after. Default JSON.parse. */
    parse?: (raw: string) => unknown;
};

type Area = "local" | "session";
type Entry = { value: unknown };
type Snapshot = string | Entry | null;

// Values the storage refused (quota, private mode, no window), kept so they outlive the failed write.
const memory = new Map<string, Entry | null>();
// Same-tab listeners: the storage event only reaches other tabs.
const local = new Set<() => void>();

function areaOf(name: Area): Storage | undefined {
    try {
        return typeof window === "undefined" ? undefined : name === "session" ? window.sessionStorage : window.localStorage;
    } catch {
        return undefined;
    }
}

function read(name: Area, key: string): Snapshot {
    const id = `${name}:${key}`;
    if (memory.has(id)) return memory.get(id) ?? null;
    try {
        return areaOf(name)?.getItem(key) ?? null;
    } catch {
        return null;
    }
}

function write<T>(name: Area, key: string, entry: { value: T } | null, serialize: (value: T) => string) {
    const id = `${name}:${key}`;
    try {
        const area = areaOf(name);
        if (!area) throw new Error("No storage");
        if (entry) area.setItem(key, serialize(entry.value));
        else area.removeItem(key);
        memory.delete(id);
    } catch {
        memory.set(id, entry);
    }
    for (const listener of local) listener();
}

const sameKind = (value: unknown, fallback: unknown) =>
    fallback == null || (typeof value === typeof fallback && value !== null && Array.isArray(value) === Array.isArray(fallback));

function decode<T>(snap: Snapshot, fallback: T, validate: ((value: unknown) => boolean) | undefined, parse: (raw: string) => unknown): T {
    if (snap === null) return fallback;
    if (typeof snap === "object") return snap.value as T;
    try {
        const value = parse(snap);
        return (validate ? validate(value) : sameKind(value, fallback)) ? (value as T) : fallback;
    } catch {
        return fallback;
    }
}

/**
 * useState kept in localStorage (or sessionStorage), in sync across tabs and across hooks with the same key.
 * Stored data is untrusted: bad JSON, a failed `validate` or a missing or throwing storage give `defaultValue`,
 * never an error. A write the storage refuses still holds in memory. The server render and hydration show `defaultValue`.
 * Returns `[value, setValue, clear]`; `setValue` takes a value or an updater, and both functions are stable per key.
 */
export function usePersistentState<T>(
    key: string,
    defaultValue: T,
    options: PersistentStateOptions<T> = {},
): [T, (next: SetStateAction<T>) => void, () => void] {
    const { validate, storage = "local", serialize = JSON.stringify, parse = JSON.parse } = options;
    const latest = useRef({ defaultValue, validate, serialize, parse });
    useLayoutEffect(() => {
        latest.current = { defaultValue, validate, serialize, parse };
    });

    const subscribe = useCallback(
        (onChange: () => void) => {
            const onStorage = (e: StorageEvent) => {
                if ((e.key !== null && e.key !== key) || e.storageArea !== areaOf(storage)) return;
                // Another tab wrote or cleared: its value wins over one held in memory.
                for (const id of memory.keys()) if (e.key === null ? id.startsWith(`${storage}:`) : id === `${storage}:${key}`) memory.delete(id);
                onChange();
            };
            local.add(onChange);
            window.addEventListener("storage", onStorage);
            return () => {
                local.delete(onChange);
                window.removeEventListener("storage", onStorage);
            };
        },
        [key, storage],
    );

    const snap = useSyncExternalStore(subscribe, () => read(storage, key), () => null);
    // Decoded once per stored value, so an inline default or validate keeps the value's identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const value = useMemo(() => decode(snap, defaultValue, validate, parse), [snap, key, storage]);

    const setValue = useCallback(
        (next: SetStateAction<T>) => {
            const { defaultValue, validate, serialize, parse } = latest.current;
            const resolved = typeof next === "function" ? (next as (prev: T) => T)(decode(read(storage, key), defaultValue, validate, parse)) : next;
            write(storage, key, { value: resolved }, serialize);
        },
        [key, storage],
    );
    const clear = useCallback(() => write(storage, key, null, latest.current.serialize), [key, storage]);

    return [value, setValue, clear];
}
