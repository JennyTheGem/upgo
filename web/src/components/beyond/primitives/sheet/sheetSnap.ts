import { project } from "../../animate/release";

// How far past the lowest rest the projected landing has to be to close.
export const DISMISS_OFFSET = 80;

/**
 * Where a released sheet goes. `offset` is its downward translate in px,
 * `rests` the offsets it can settle at, ascending (fully open first). The
 * flick is projected forward first, so a throw lands where it was heading.
 */
export function settleSheet(offset: number, velocity: number, rests: number[]): number | "close" {
    const landing = offset + project(velocity);
    if (landing > rests[rests.length - 1] + DISMISS_OFFSET) return "close";
    return rests.reduce((best, r) => (Math.abs(r - landing) < Math.abs(best - landing) ? r : best));
}

/**
 * Downward offsets of each rest for a panel `height` px tall, sized to the
 * largest one. `snaps` are visible heights as viewport fractions, ascending.
 */
export function sheetRests(height: number, snaps: readonly number[] | undefined): number[] {
    if (!snaps?.length) return [0];
    const top = snaps[snaps.length - 1];
    return snaps.map((f) => Math.round(height * (1 - f / top))).reverse();
}
