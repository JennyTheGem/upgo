type Row = { label: string; disabled?: boolean };

/**
 * The row an arrow key, Home or End moves to, skipping disabled rows. Wraps at the ends
 * unless `wrap` is false, where it stays put.
 */
export function nextRow(rows: Row[], at: number, key: string, wrap = true): number {
    const n = rows.length;
    const step = key === "ArrowUp" || key === "End" ? -1 : 1;
    let i = key === "Home" ? -1 : key === "End" ? n : at < 0 && step < 0 ? n : at;
    for (let tries = 0; tries < n; tries++) {
        i += step;
        if (!wrap && (i < 0 || i >= n)) return at;
        i = (i + n) % n;
        if (!rows[i].disabled) return i;
    }
    return at;
}

/** Which arrow keys move: one axis, or `both` as a radio group takes them. */
export type RovingAxis = "horizontal" | "vertical" | "both";

export type RovingOptions = {
    /** False stops at the first and last item instead of wrapping. */
    wrap?: boolean;
    /** Items arrows pass over, such as disabled ones. */
    skip?: (index: number) => boolean;
};

/**
 * The item an arrow key, Home or End moves to in a row of `n` from `at`, or -1 for any other key.
 * Wraps at the ends unless `wrap` is false, and passes over the items `skip` names. Right to left
 * swaps Left and Right. From no item, forward starts at the first.
 */
export function rovingIndex(
    key: string,
    at: number,
    n: number,
    axis: RovingAxis = "horizontal",
    rtl = false,
    { wrap = true, skip }: RovingOptions = {},
): number {
    if (n === 0) return -1;
    const across = axis !== "vertical";
    const down = axis !== "horizontal";
    const step =
        key === "Home" || (down && key === "ArrowDown") || (across && key === (rtl ? "ArrowLeft" : "ArrowRight")) ? 1
        : key === "End" || (down && key === "ArrowUp") || (across && key === (rtl ? "ArrowRight" : "ArrowLeft")) ? -1
        : 0;
    if (step === 0) return -1;
    let i = key === "Home" ? -1 : key === "End" ? n : at < 0 ? (step > 0 ? -1 : n) : at;
    for (let tries = 0; tries < n; tries++) {
        i += step;
        if (!wrap && (i < 0 || i >= n)) return at;
        i = (i + n) % n;
        if (!skip?.(i)) return i;
    }
    return at < 0 ? -1 : at;
}

type KeyEventLike = { key: string; target: EventTarget | null; currentTarget: Element; preventDefault: () => void };

/**
 * One tab stop, arrow keys inside: moves focus from the item holding it to the next of `items`.
 * Returns the item focused, or null when the key is not a move or focus is on none of them.
 */
export function rovingFocus(event: KeyEventLike, items: HTMLElement[], axis: RovingAxis = "horizontal", options?: RovingOptions): HTMLElement | null {
    const at = items.indexOf(event.target as HTMLElement);
    if (at < 0) return null;
    const to = rovingIndex(event.key, at, items.length, axis, getComputedStyle(event.currentTarget).direction === "rtl", options);
    if (to < 0) return null;
    event.preventDefault();
    items[to].focus();
    return items[to];
}

/**
 * The first enabled row whose label starts with `text`. A repeated single letter
 * cycles through the rows starting with it, as a native select does.
 */
export function typeahead(rows: Row[], text: string, from: number): number {
    const q = text.toLowerCase();
    const cycle = [...q].every((c) => c === q[0]);
    const query = cycle ? q[0] : q;
    const start = cycle ? from + 1 : Math.max(from, 0);
    const n = rows.length;
    for (let i = 0; i < n; i++) {
        const row = rows[(start + i) % n];
        if (!row.disabled && row.label.toLowerCase().startsWith(query)) return (start + i) % n;
    }
    return -1;
}

// Keys typed closer together than this are one search.
const TYPE_PAUSE_MS = 500;

/** Collects typeahead keys into one search until the typing pauses. */
export function typeBuffer() {
    let text = "";
    let at = -Infinity;
    return {
        add(key: string): string {
            const now = Date.now();
            text = now - at > TYPE_PAUSE_MS ? key : text + key;
            at = now;
            return text;
        },
        /** True mid-word, where a space belongs to the search. */
        get active() {
            return Date.now() - at < TYPE_PAUSE_MS;
        },
    };
}
