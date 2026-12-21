// The single import point for the animation engine. Everything else in the
// library imports motion from here, never from "motion/react" directly, so the
// engine stays swappable. It exports `motion`, not `m`: `m` only animates
// inside LazyMotion, and components have to work without BeyondProvider.
import type { MotionValue } from "motion/react";

export { motion, LayoutGroup, AnimatePresence, useIsPresent, useInView, useScroll, useVelocity, useSpring, animate, motionValue } from "motion/react";
export type { Transition, MotionValue, UseScrollOptions, PanInfo } from "motion/react";

/**
 * Settles when `run`, animating `value`, finishes (true) or is stopped, jumped or replaced (false).
 * An animation's own promise never settles once stopped, so awaiting it alone can hang forever.
 * An element animation has no value to watch: only the next animation on that element stops it,
 * so the caller's own run counter has to cover that case.
 */
export function ended(run: { finished: Promise<unknown> }, value?: MotionValue): Promise<boolean> {
    return new Promise((resolve) => {
        const off = value?.on("animationCancel", () => {
            off?.();
            resolve(false);
        });
        void run.finished.then(() => {
            off?.();
            resolve(true);
        });
    });
}
