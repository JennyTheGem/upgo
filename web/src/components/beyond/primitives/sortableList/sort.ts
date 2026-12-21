// The geometry of a vertical reorder. Slots are the rows' layout boxes in list coordinates, without transforms.

export type Slot = { top: number; height: number };

/** The space between rows, read from the first two. */
export const gapOf = (slots: readonly Slot[]) => (slots.length > 1 ? Math.max(0, slots[1].top - slots[0].top - slots[0].height) : 0);

/** How far row `i` steps aside while row `from` hovers over index `to`. */
export function shiftOf(i: number, from: number, to: number, slots: readonly Slot[], gap: number) {
    const step = slots[from].height + gap;
    if (i > from && i <= to) return -step;
    if (i < from && i >= to) return step;
    return 0;
}

/** How far row `from` travels to sit at index `to`. */
export function offsetOf(from: number, to: number, slots: readonly Slot[], gap: number) {
    let d = 0;
    for (let i = from + 1; i <= to; i++) d += slots[i].height + gap;
    for (let i = to; i < from; i++) d -= slots[i].height + gap;
    return d;
}

/** The index row `from` lands at with its middle at `mid`: past a row's middle is past the row. */
export function indexAt(mid: number, from: number, slots: readonly Slot[]) {
    let to = from;
    for (let i = from + 1; i < slots.length; i++) if (mid > slots[i].top + slots[i].height / 2) to = i;
    for (let i = from - 1; i >= 0; i--) if (mid < slots[i].top + slots[i].height / 2) to = i;
    return to;
}

/** A copy of `list` with the entry at `from` moved to `to`. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
    const next = list.slice();
    next.splice(to, 0, ...next.splice(from, 1));
    return next;
}
