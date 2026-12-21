import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

import { usePortalTarget } from "../../overlay/portalTarget";
import { announce } from "../../state/announce";
import { cx } from "../../utils";
import { getToasts, registerHost, subscribe, toast, TOAST_DURATIONS, type ToastEntry, type ToastVariant } from "../toast/toastQueue";
import { pixelPresetFor } from "../pixelGlyph/pixelPresets";
import ActivityIsland, { type ActivityIslandProps } from "./ActivityIsland";
import { isHidden, onVisibility } from "../../animate/loopGate";

export type IslandToastHostProps = {
    /** Time on screen per variant in ms, over TOAST_DURATIONS. A toast's own duration wins. */
    durations?: Partial<Record<ToastVariant, number>>;
    /** Edge hangs from the top of the window, float is a pill a little below it. */
    placement?: "edge" | "float";
    /** Moves focus to the toast's action. null turns it off. */
    hotkey?: string | null;
    /** The action button's text when a toast has an action but no actionLabel. */
    actionLabel?: string;
    /** The close button's accessible name. Every toast has one, and Escape inside the island closes it too. */
    dismissLabel?: string;
    queuedLabel?: (count: number) => string;
    className?: string;
};

const noSubscribe = () => () => {};
const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);
const announced = new WeakSet<ToastEntry>();

// What each variant looks like on the island: an outcome draws its mark, info is text alone unless its
// message opens with a preset's word ("Retrying", "Syncing"), which then shows that glyph.
const LOOK: Record<ToastVariant, Pick<ActivityIslandProps, "status" | "activity" | "icon">> = {
    loading: { status: "loading", activity: "loading" },
    success: { status: "success" },
    error: { status: "error" },
    info: { status: "idle", icon: null },
    warning: { status: "idle", activity: "alert" },
};

/**
 * Shows toast() calls in an Activity Island at the top of the window: the newest on screen, the rest waiting
 * behind it. Mount once near the root, with BeyondProvider's own host turned off (`toast={false}`).
 */
export function IslandToastHost({ durations, placement = "edge", hotkey = "F8", actionLabel = "Open", dismissLabel = "Dismiss", queuedLabel = (n) => `${n} more`, className }: IslandToastHostProps) {
    const toasts = useSyncExternalStore(subscribe, getToasts, getToasts);
    const active: ToastEntry | undefined = toasts[0];
    const portalTarget = usePortalTarget();
    const client = useSyncExternalStore(noSubscribe, () => true, () => false);
    const hidden = useSyncExternalStore(onVisibility, isHidden, () => false);
    const root = useRef<HTMLDivElement>(null);
    const left = useRef<{ entry: ToastEntry | null; ms: number }>({ entry: null, ms: 0 });
    const [pointed, setPointed] = useState(false);
    const [focused, setFocused] = useState(false);
    // The last toast stays drawn while the island folds away.
    const [last, setLast] = useState(active);
    if (active && active !== last) setLast(active);
    if (!active && (pointed || focused)) {
        setPointed(false);
        setFocused(false);
    }

    useEffect(registerHost, []);

    const duration = active ? (active.duration ?? durations?.[active.variant] ?? TOAST_DURATIONS[active.variant]) : 0;
    // Nothing times out while it is being read or cannot be seen (WCAG 2.2.1).
    const paused = pointed || focused || hidden;
    useEffect(() => {
        if (!active || duration <= 0 || !Number.isFinite(duration)) return;
        // A toast back from the queue, or updated, gets its full time again.
        if (left.current.entry !== active) left.current = { entry: active, ms: duration };
        if (paused) return;
        const started = Date.now();
        const timer = setTimeout(() => toast.dismiss(active.id), left.current.ms);
        return () => {
            clearTimeout(timer);
            left.current.ms -= Date.now() - started;
        };
    }, [active, duration, paused]);

    const reach = hotkey ? `Press ${hotkey} to reach it.` : "";
    // Once per toast, the first time it is on screen. Errors interrupt.
    useEffect(() => {
        if (!active || announced.has(active)) return;
        announced.add(active);
        const parts = [active.message, ...(active.action ? [active.actionLabel ?? actionLabel, reach] : [])].filter(Boolean) as string[];
        announce(parts.map(sentence).join(" "), active.variant === "error" ? "assertive" : "polite");
    }, [active, actionLabel, reach]);

    useEffect(() => {
        if (!hotkey) return;
        const onKey = (e: KeyboardEvent) => {
            const button = root.current?.querySelector<HTMLButtonElement>(".beyIsland-action, .beyIsland-dismiss");
            if (e.key !== hotkey || e.defaultPrevented || !getToasts().length || !button) return;
            e.preventDefault();
            // The island hands focus back when the toast leaves.
            button.focus();
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [hotkey]);

    if (!client || !last) return null;
    const run = last.action;
    const named = last.variant === "success" || last.variant === "error" ? undefined : pixelPresetFor(last.message);
    const look = named ? { ...LOOK[last.variant], activity: named, icon: undefined } : LOOK[last.variant];
    const host = (
        <div ref={root} className={cx("beyIslandToasts", className)} data-placement={placement}>
            <ActivityIsland
                {...look}
                placement={placement}
                open={!!active}
                label={last.message}
                meta={toasts.length > 1 ? queuedLabel(toasts.length - 1) : undefined}
                action={
                    run
                        ? {
                              label: last.actionLabel ?? actionLabel,
                              onClick: () => {
                                  toast.dismiss(last.id);
                                  run();
                              },
                          }
                        : undefined
                }
                onDismiss={() => toast.dismiss(last.id)}
                dismissLabel={dismissLabel}
                closeAfter={null}
                announceOutcome={false}
                onPointerEnter={() => setPointed(true)}
                onPointerLeave={() => setPointed(false)}
                onFocus={() => setFocused(true)}
                onBlur={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false);
                }}
            />
        </div>
    );
    return createPortal(host, portalTarget ?? document.body);
}
