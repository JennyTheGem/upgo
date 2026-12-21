// Where a released drag is heading. A commit or cancel (dismiss, confirm, swipe to act) looks a
// fixed time ahead at the release speed. A snap between rests (sheets, carousels) picks the rest
// nearest to where the flick would coast to a stop.

/** Seconds a commit or cancel looks ahead, at the release speed. */
export const LOOKAHEAD = 0.3;

/** Speed a coasting flick keeps per ms. Closer to 1 carries further. */
export const DECELERATION = 0.99;

/** Where a release at `position`, moving at `velocity` per second, is heading. Compare it to the commit threshold. */
export const heading = (position: number, velocity: number, lookahead = LOOKAHEAD) => position + velocity * lookahead;

/** How far a release at `velocity` per second coasts before it stops, keeping `rate` of its speed per ms. */
export const project = (velocity: number, rate = DECELERATION) => ((velocity / 1000) * rate) / (1 - rate);

/** `over` px past an edge shows less the further it goes, approaching `size`. */
export const rubberband = (over: number, size: number, c = 0.55) => (over * size * c) / (size + c * over);

export type Sample = { x: number; t: number };

/** Pointer speed in px/s over the last 100ms, so a pause before lifting reads as still. */
export function velocityOf(samples: Sample[], window = 100) {
    const last = samples[samples.length - 1];
    if (!last) return 0;
    const first = samples.find((s) => last.t - s.t <= window) ?? last;
    const dt = last.t - first.t;
    return dt > 0 ? ((last.x - first.x) / dt) * 1000 : 0;
}
