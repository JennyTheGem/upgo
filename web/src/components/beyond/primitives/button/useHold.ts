import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

import { haptic } from "../../utils";

const DEFAULT_MS = 800;
// How far outside the button a held pointer may drift before the hold cancels.
const SLOP = 10;

type Key = (event: KeyboardEvent<HTMLButtonElement>) => void;
type Pointer = (event: PointerEvent<HTMLButtonElement>) => void;

export type HoldHandlers = {
    onKeyDown?: Key;
    onKeyUp?: Key;
    onPointerDown?: Pointer;
    onPointerUp?: Pointer;
    onPointerMove?: Pointer;
    onPointerLeave?: Pointer;
    onPointerCancel?: Pointer;
};

/**
 * Hold to confirm. A press held to the end dispatches the click itself, and
 * `blocks()` turns every other click away, so pointer and keyboard share one path.
 * `theirs` are the caller's own handlers, which keep running alongside. `slop` is how far
 * in px a held pointer may drift off the button. A completed hold gives one haptic tick.
 */
export function useHold(holdToConfirm: boolean | number | undefined, blocked: boolean, theirs: HoldHandlers, slop = SLOP) {
    const ms = holdToConfirm === true ? DEFAULT_MS : typeof holdToConfirm === "number" ? holdToConfirm : 0;
    const [holding, setHolding] = useState(false);
    const timer = useRef<number | undefined>(undefined);
    // Set the moment a hold completes, so the click it dispatches is the one that gets through.
    const satisfied = useRef(false);
    useEffect(() => () => window.clearTimeout(timer.current), []);

    const cancel = () => {
        window.clearTimeout(timer.current);
        setHolding(false);
    };

    // The element comes from the event: the hold always starts from a press on the button itself.
    const start = (event: { currentTarget: HTMLElement }) => {
        if (ms === 0 || blocked) return false;
        const element = event.currentTarget;
        setHolding(true);
        timer.current = window.setTimeout(() => {
            setHolding(false);
            if (!element.matches(":disabled")) haptic();
            satisfied.current = true;
            element.click();
            // click() is synchronous. Reset here too: a button disabled mid-hold
            // never receives it, and the next plain click must not pass.
            satisfied.current = false;
        }, ms);
        return true;
    };

    const track = (event: PointerEvent<HTMLElement>) => {
        if (!holding) return;
        const r = event.currentTarget.getBoundingClientRect();
        const dx = Math.max(r.left - event.clientX, 0, event.clientX - r.right);
        const dy = Math.max(r.top - event.clientY, 0, event.clientY - r.bottom);
        if (Math.hypot(dx, dy) > slop) cancel();
    };

    const handlers: HoldHandlers = ms === 0 ? theirs : {
        onKeyDown: (event) => {
            theirs.onKeyDown?.(event);
            if (event.repeat || (event.key !== "Enter" && event.key !== " ")) return;
            event.preventDefault();
            start(event);
        },
        onKeyUp: (event) => {
            theirs.onKeyUp?.(event);
            cancel();
        },
        // The primary button only: a right-click held open on a menu must not confirm.
        // Captured, so a finger that drifts off and back keeps the hold.
        onPointerDown: (event) => {
            theirs.onPointerDown?.(event);
            if (event.button !== 0 || !start(event)) return;
            try {
                event.currentTarget.setPointerCapture?.(event.pointerId);
            } catch {
                // An untracked pointer id: pointerleave still ends the hold.
            }
        },
        onPointerUp: (event) => {
            theirs.onPointerUp?.(event);
            cancel();
        },
        onPointerMove: (event) => {
            theirs.onPointerMove?.(event);
            track(event);
        },
        onPointerLeave: (event) => {
            theirs.onPointerLeave?.(event);
            track(event);
        },
        onPointerCancel: (event) => {
            theirs.onPointerCancel?.(event);
            cancel();
        },
    };

    return { ms, holding, handlers, blocks: () => ms > 0 && !satisfied.current };
}
