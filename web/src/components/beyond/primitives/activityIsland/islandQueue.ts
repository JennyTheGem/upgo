// The island queue. A plain module store, so island.track() works from anywhere,
// not only from components. One IslandHost shows it, mounted by the app or handed
// to BeyondProvider.

import type { Status } from "../../state/status";
import type { PixelPresetName } from "../pixelGlyph/pixelPresets";

export type IslandTaskOptions = {
    /** What the task is doing: "Uploading 12 photos". */
    label: string;
    detail?: string;
    meta?: string;
    /** The Pixel Glyph preset it shows. Defaults to the preset the label opens with. */
    activity?: PixelPresetName;
    /** 0 to 1. */
    progress?: number;
    step?: number;
    steps?: number;
    /** It waits on the user: it comes to the main pill and is announced. */
    attention?: boolean;
    action?: { label: string; onClick: () => void };
    /** Milliseconds a success stays before it leaves; null keeps it. Defaults to the host's closeAfter. */
    closeAfter?: number | null;
};

export type IslandTask = IslandTaskOptions & {
    id: string;
    status: Status;
    startedAt: number;
    /** When it succeeded or failed. */
    endedAt?: number;
};

export type IslandHandle = {
    id: string;
    /** Changes the task in place. False when it is gone. */
    update: (patch: Partial<IslandTaskOptions>) => boolean;
    /** Ends it as a success, with a new label if given. */
    succeed: (label?: string) => boolean;
    /** Ends it as an error, with a new label if given. Errors stay until dismissed. */
    fail: (label?: string) => boolean;
    dismiss: () => void;
};

export type IslandTrackOptions<T> = IslandTaskOptions & {
    /** The label once the promise resolves. Defaults to the label. */
    success?: string | ((value: T) => string);
    /** The label once it rejects. Defaults to the label. */
    error?: string | ((reason: unknown) => string);
};

// Oldest first: the main pill shows the first, the rest wait in the bubble.
let tasks: readonly IslandTask[] = [];
let nextId = 0;
let hosts = 0;
let warned = false;
const listeners = new Set<() => void>();

const set = (next: readonly IslandTask[]) => {
    tasks = next;
    listeners.forEach((listener) => listener());
};

export const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};

export const getTasks = () => tasks;

/** Counts mounted hosts, so a task with nowhere to show warns in dev. Returns the unregister. */
export function registerHost(): () => void {
    hosts++;
    return () => {
        hosts--;
    };
}

function patch(id: string, next: Partial<IslandTask>): boolean {
    if (!tasks.some((t) => t.id === id)) return false;
    set(tasks.map((t) => (t.id === id ? { ...t, ...next } : t)));
    return true;
}

const end = (id: string, status: "success" | "error", label?: string) => patch(id, { status, endedAt: Date.now(), ...(label === undefined ? {} : { label }) });

function dismiss(id: string) {
    if (tasks.some((t) => t.id === id)) set(tasks.filter((t) => t.id !== id));
}

/** Shows a running task. End it with the handle's succeed or fail. */
function start(options: IslandTaskOptions): IslandHandle {
    if (import.meta.env.DEV && hosts === 0 && !warned) {
        warned = true;
        console.warn("[island] no IslandHost is mounted, so tasks are queued but not shown.");
    }
    const id = `island-${++nextId}`;
    set([...tasks, { ...options, id, status: "loading", startedAt: Date.now() }]);
    return {
        id,
        update: (p) => patch(id, p),
        succeed: (label) => end(id, "success", label),
        fail: (label) => end(id, "error", label),
        dismiss: () => dismiss(id),
    };
}

/** A running task that turns into a success or an error when the promise settles. */
function track<T>(work: Promise<T>, { success, error, ...options }: IslandTrackOptions<T>): IslandHandle {
    const task = start(options);
    work.then(
        (value) => task.succeed(typeof success === "function" ? success(value) : success),
        (reason: unknown) => task.fail(typeof error === "function" ? error(reason) : error),
    );
    return task;
}

export const island = {
    start,
    track,
    dismiss,
    clear: () => {
        if (tasks.length) set([]);
    },
};
