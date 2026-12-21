/** How many graphemes stay before and after the ellipsis. */
export type Cut = { head: number; tail: number };

/** The last path segment with its separator, or else the file extension, in graphemes. */
export function defaultKeepEnd(parts: string[]): number {
    const sep = Math.max(parts.lastIndexOf("/"), parts.lastIndexOf("\\"));
    if (sep > 0 && sep < parts.length - 1) return parts.length - sep;
    const dot = parts.lastIndexOf(".");
    const ext = dot > 0 && parts.length - dot <= 9 && !parts.slice(dot).some((p) => /\s/.test(p));
    return ext ? parts.length - dot : 0;
}

/** `kept` graphemes split evenly, the end never shorter than `keepEnd` while there is room. */
export function split(kept: number, keepEnd: number): Cut {
    const tail = Math.min(kept, Math.max(keepEnd, Math.floor(kept / 2)));
    return { head: kept - tail, tail };
}

/** The longest cut of `count` graphemes that `fits`, found by halving. Keeps none when nothing fits. */
export function middleCut(count: number, keepEnd: number, fits: (cut: Cut) => boolean): Cut {
    let lo = 0, hi = count - 1;
    while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (fits(split(mid, keepEnd))) lo = mid;
        else hi = mid - 1;
    }
    return split(lo, keepEnd);
}
