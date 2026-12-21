import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

import { animate, ended, motionValue } from "../../animate/motion";
import { useSprings } from "../../animate/springs";

/**
 * Springs `ref`'s height (or width) open and shut with `open`, from the size on screen, so a reversal
 * mid flight never jumps. Shut, the element is `hidden`, so its controls leave the tab order. Returns
 * the first render's `hidden`; every later one is written here, after the close has finished.
 */
export function useCollapse(ref: RefObject<HTMLElement | null>, open: boolean, axis: "height" | "width" = "height"): boolean {
    const springs = useSprings();
    const [height] = useState(() => motionValue(0));
    const [startHidden] = useState(!open);
    const prev = useRef(open);
    const runs = useRef(0);

    // null is the resting open size: auto and unclipped, so content can grow and focus rings show.
    const size = (v: number | null) => {
        const el = ref.current;
        if (!el) return;
        el.style[axis] = v === null ? "" : `${v}px`;
        el.style.overflow = v === null ? "" : "hidden";
    };

    useEffect(() => {
        const off = height.on("change", size);
        return () => {
            off();
            height.stop();
        };
        // size reads only the ref and axis.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [height, axis]);

    useLayoutEffect(() => {
        const el = ref.current;
        if (!el || prev.current === open) return;
        prev.current = open;
        const run = ++runs.current;
        const from = height.isAnimating() ? height.get() : el.hidden ? 0 : el.getBoundingClientRect()[axis];
        el.hidden = false;
        const done = () => {
            if (run !== runs.current) return;
            size(null);
            el.hidden = !open;
        };
        if (springs.reduceMotion) {
            height.stop();
            return done();
        }
        if (!height.isAnimating()) {
            height.jump(from);
            size(from);
        }
        void ended(animate(height, open ? (axis === "height" ? el.scrollHeight : el.scrollWidth) : 0, springs.settle), height).then(done);
        // size reads only the ref and axis.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, height, springs, ref, axis]);

    return startHidden;
}
