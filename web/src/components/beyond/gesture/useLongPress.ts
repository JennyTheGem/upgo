import { useCallback, useEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";

/** How long a press is held before it counts. */
export const LONG_PRESS_MS = 500;
/** Pointer travel that turns a hold into a drag or scroll, which cancels it. */
export const LONG_PRESS_TOLERANCE = 10;

export type LongPressOptions = {
    delay?: number;
    tolerance?: number;
};

/**
 * Press-and-hold handlers to spread on an element, for touch, pen or the main mouse button.
 * Moving past the tolerance or a scroll cancels it.
 * The click that ends a fired hold is swallowed, so the element can keep its own click.
 * `data-long-press` is "holding" then "fired", for CSS feedback. Returns undefined without
 * a callback, so it spreads unconditionally.
 *
 * A long press is hidden and slow: never make it the only way. Offer the same action
 * through a visible control or a menu as well.
 */
export function useLongPress(
    onLongPress: (() => void) | undefined,
    { delay = LONG_PRESS_MS, tolerance = LONG_PRESS_TOLERANCE }: LongPressOptions = {},
) {
    const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
    const start = useRef<{ x: number; y: number } | null>(null);
    const down = useRef(false);
    const fired = useRef(false);
    const unscroll = useRef<() => void>(undefined);
    const latest = useRef(onLongPress);
    useEffect(() => {
        latest.current = onLongPress;
    });
    const [phase, setPhase] = useState<"holding" | "fired">();

    const cancel = useCallback(() => {
        clearTimeout(timer.current);
        unscroll.current?.();
        start.current = null;
        down.current = false;
        setPhase(undefined);
    }, []);
    // Unmounting, or losing the callback mid press, ends the hold.
    const enabled = !!onLongPress;
    useEffect(() => cancel, [enabled, cancel]);

    if (!onLongPress) return undefined;
    return {
        "data-long-press": phase,
        onPointerDown: (e: PointerEvent) => {
            // A Ctrl+click is a right click on a Mac.
            if (e.button !== 0 || !e.isPrimary || e.ctrlKey) return;
            fired.current = false;
            down.current = true;
            start.current = { x: e.clientX, y: e.clientY };
            setPhase("holding");
            clearTimeout(timer.current);
            // A scroll that moves the element under a still pointer is not a hold either. Other boxes may scroll.
            unscroll.current?.();
            const el = e.currentTarget;
            const onScroll = (s: Event) => {
                if (!(s.target instanceof Node) || s.target.contains(el)) cancel();
            };
            window.addEventListener("scroll", onScroll, true);
            unscroll.current = () => window.removeEventListener("scroll", onScroll, true);
            timer.current = setTimeout(() => {
                fired.current = true;
                start.current = null;
                setPhase("fired");
                latest.current?.();
            }, delay);
        },
        onPointerMove: (e: PointerEvent) => {
            const s = start.current;
            if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > tolerance) cancel();
        },
        onPointerUp: cancel,
        onPointerCancel: cancel,
        onPointerLeave: cancel,
        // A touch hold also opens the native context menu. A right click is left alone.
        onContextMenu: (e: MouseEvent) => {
            if (!down.current) return;
            e.preventDefault();
            e.stopPropagation();
        },
        onClickCapture: (e: MouseEvent) => {
            // A keyboard or scripted click has no detail, so it is never the hold's own.
            if (!fired.current || !e.detail) return;
            fired.current = false;
            e.preventDefault();
            e.stopPropagation();
        },
    };
}
