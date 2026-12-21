import { useEffect, useRef, useState } from "react";

import { animate as spring, motionValue, type MotionValue, type Transition } from "./motion";

/** Which end the slots line up from when the count changes. `"end"` suits a window that keeps the latest values. */
export type MorphAlign = "start" | "end";

/** Slot `i` of a new count: the old slot it lines up with, or its nearest old neighbour when it is new. */
function lineUp<T>(old: T[], count: number, align: MorphAlign, i: number) {
    const j = align === "end" ? i - (count - old.length) : i;
    return { kept: j >= 0 && j < old.length, from: old[Math.min(old.length - 1, Math.max(0, j))] };
}

/**
 * Moves each number to its target on its own spring, starting from where it is now. A new count keeps
 * the slots that line up, and a new slot springs from its neighbour.
 */
export function useMorph(target: number[], transition: Transition, on: boolean, align: MorphAlign = "start") {
    const key = target.join(" ");
    const [shown, setShown] = useState(target);
    const [wasOn, setWasOn] = useState(on);
    if (on !== wasOn) setWasOn(on);
    // Just turned on: the numbers jump, so the next spring starts there.
    if (on && !wasOn) setShown(target);
    else if (on && shown.length !== target.length) {
        setShown(target.map((t, i) => (shown.length ? lineUp(shown, target.length, align, i).from : t)));
    }
    const values = useRef<MotionValue<number>[]>([]);

    useEffect(() => {
        const next = key ? key.split(" ").map(Number) : [];
        const old = values.current;
        if (!on) {
            old.forEach((v) => v.stop());
            values.current = [];
            return;
        }
        if (old.length !== next.length) {
            values.current = next.map((v, i) => {
                if (!old.length) return motionValue(v);
                const { kept, from } = lineUp(old, next.length, align, i);
                return kept ? from : motionValue(from.get());
            });
            const kept = new Set(values.current);
            old.forEach((v) => {
                if (!kept.has(v)) v.stop();
            });
        }
        let frame = 0;
        const redraw = () => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => setShown(values.current.map((v) => v.get())));
        };
        const offs = values.current.map((v) => v.on("change", redraw));
        const runs = values.current.map((v, i) => spring(v, next[i], transition));
        return () => {
            offs.forEach((off) => off());
            runs.forEach((run) => run.stop());
            cancelAnimationFrame(frame);
        };
    }, [key, on, transition, align]);

    return on && shown.length === target.length ? shown : target;
}
