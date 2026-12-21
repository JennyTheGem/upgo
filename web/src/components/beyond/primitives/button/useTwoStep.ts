import { useEffect, useRef, useState, type FocusEvent, type KeyboardEvent } from "react";

import { announce } from "../../state/announce";

const DEFAULT_MS = 3000;
// A second press this soon is still part of the first double click.
const GUARD_MS = 350;

type Key = (event: KeyboardEvent<HTMLButtonElement>) => void;
type Blur = (event: FocusEvent<HTMLButtonElement>) => void;

export type TwoStepHandlers = { onKeyDown?: Key; onBlur?: Blur };

/**
 * Press twice to confirm. The first press arms the button and announces `hint`,
 * the second within `ms` goes through. Escape, blur and the timeout disarm it.
 * `theirs` are the caller's own handlers, which keep running alongside.
 */
export function useTwoStep(twoStep: boolean | number | undefined, hint: string, theirs: TwoStepHandlers) {
    const ms = twoStep === true ? DEFAULT_MS : typeof twoStep === "number" ? twoStep : 0;
    const [armed, setArmed] = useState(false);
    const timer = useRef<number | undefined>(undefined);
    // 0 while disarmed. A ref, so two presses inside one render still see each other.
    const armedAt = useRef(0);
    useEffect(() => () => window.clearTimeout(timer.current), []);

    const disarm = () => {
        window.clearTimeout(timer.current);
        armedAt.current = 0;
        setArmed(false);
    };

    /** True when the click stops here: it armed the button, or came too soon after. */
    const intercept = () => {
        if (ms === 0) return false;
        if (armedAt.current === 0) {
            armedAt.current = Date.now();
            setArmed(true);
            if (hint) announce(hint);
            timer.current = window.setTimeout(disarm, ms);
            return true;
        }
        if (Date.now() - armedAt.current < GUARD_MS) return true;
        disarm();
        return false;
    };

    const handlers: TwoStepHandlers = ms === 0 ? theirs : {
        onKeyDown: (event) => {
            theirs.onKeyDown?.(event);
            // A held Enter clicks again on every repeat, which would confirm without a second press.
            if (event.key === "Enter" && event.repeat) event.preventDefault();
            if (event.key !== "Escape" || armedAt.current === 0) return;
            // Consumed, so an Escape that disarms does not also close the dialog around it.
            event.preventDefault();
            event.stopPropagation();
            disarm();
        },
        onBlur: (event) => {
            theirs.onBlur?.(event);
            if (armedAt.current !== 0) disarm();
        },
    };

    return { ms, armed, intercept, handlers };
}
