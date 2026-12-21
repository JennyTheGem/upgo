import { useEffect, useRef, useState } from "react";

import { announce } from "./announce";
import "./status.css";

// The one status vocabulary every component in the library speaks. A control
// that can fail reports the same four words, paints from the same variable, and
// announces the same way, so knowing one component teaches all of them.
export type Status = "idle" | "loading" | "success" | "error";

// How long a settled state stays before it returns to idle. An error stays
// longer because it has to be read, not merely noticed.
export const STATUS_DWELL = { success: 1200, error: 2400 } as const;

export const isPromise = (value: unknown): value is Promise<unknown> =>
    typeof (value as Promise<unknown> | undefined)?.then === "function";

export type StatusLabels = { success?: string; error?: string };

/**
 * Drives a control's status from whatever its handler returns.
 *
 * `controlled` wins when given, so a caller that owns the state elsewhere passes
 * it straight through and this becomes a no-op.
 */
export function useStatus(controlled?: Status, labels?: StatusLabels) {
    const [internal, setInternal] = useState<Status>("idle");
    const timer = useRef<number | undefined>(undefined);
    const live = useRef(true);
    const runs = useRef(0);

    useEffect(() => {
        live.current = true;
        return () => {
            live.current = false;
            window.clearTimeout(timer.current);
        };
    }, []);

    const settle = (next: "success" | "error") => {
        if (!live.current) return;
        setInternal(next);
        const message = next === "error" ? labels?.error : labels?.success;
        if (message) announce(message);
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => {
            if (live.current) setInternal("idle");
        }, STATUS_DWELL[next]);
    };

    /**
     * Watch a handler's return value. Returns true when it was a promise.
     *
     * Attaching a rejection handler here is the point: without one a failed
     * action becomes an unhandled rejection and the control returns to idle
     * looking exactly like a success.
     */
    const observe = (result: unknown): boolean => {
        if (!isPromise(result)) return false;
        window.clearTimeout(timer.current);
        setInternal("loading");
        // Only the newest promise may settle: an older, slower one would end the newer loading state.
        const run = ++runs.current;
        const done = (next: "success" | "error") => run === runs.current && settle(next);
        result.then(() => done("success"), () => done("error"));
        return true;
    };

    return { status: controlled ?? internal, observe, setStatus: setInternal };
}
