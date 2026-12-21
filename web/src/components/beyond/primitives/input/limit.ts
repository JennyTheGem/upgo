import { useEffect, useRef } from "react";

import { announce } from "../../state/announce";

export const charactersLeft = (left: number) => (left === 1 ? "1 character left" : `${left} characters left`);

/** 0 with room left, 1 in the last tenth before `max`, 2 at it. Rising a level is announced. */
export function nearLimit(count: number, max: number): 0 | 1 | 2 {
    if (count >= max) return 2;
    return max - count <= Math.max(1, Math.ceil(max / 10)) ? 1 : 0;
}

/** Announces what is left when the count enters the last tenth and again at the limit, never per keystroke. */
export function useLimitAnnounce(count: number, max: number | undefined, label: (left: number) => string) {
    const level = useRef(max ? nearLimit(count, max) : 0);
    useEffect(() => {
        if (!max) return;
        const next = nearLimit(count, max);
        if (next > level.current) announce(label(max - count));
        level.current = next;
    }, [count, max, label]);
}
