import { useEffect, type Key, type Ref, type RefObject } from "react";

/** Joins the truthy class names (or ids) with spaces. */
export const cx = (...names: unknown[]): string => names.filter(Boolean).join(" ");

/** Writes text to the clipboard, a function read now. Rejects without clipboard access, so a caller lands in error. */
export async function copyText(copy: string | (() => string)) {
    const text = typeof copy === "function" ? copy() : copy;
    if (!navigator.clipboard) throw new Error("Clipboard unavailable");
    await navigator.clipboard.writeText(text);
}

/** React keys from each item's own name, numbered when a name repeats, so a reorder or a removal keeps every row's node. */
export function stableKeys<T>(items: readonly T[], name: (item: T) => Key): string[] {
    const seen = new Map<Key, number>();
    return items.map((item) => {
        const key = name(item);
        const n = seen.get(key) ?? 0;
        seen.set(key, n + 1);
        return n ? `${String(key)}|${n}` : String(key);
    });
}

/** One ref for the component's own use and the caller's, whichever kind it is. */
export function mergeRef<T>(own: RefObject<T | null>, ref?: Ref<T>) {
    return (node: T | null) => {
        own.current = node;
        if (typeof ref === "function") ref(node);
        else if (ref) ref.current = node;
    };
}

/** What can take focus by Tab, for "is there anything focusable inside" checks. */
export const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

/** Controls that keep the arrow keys for themselves, so a container's own arrow keys skip them. */
export const OWN_KEYS =
    'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="slider"], [role="spinbutton"], [role="combobox"], [role="listbox"], [role="grid"], [role="tablist"], [role="radiogroup"], [role="menu"], [role="menubar"], [role="tree"], [role="toolbar"], [data-no-keys]';

// User-perceived characters, so an emoji or an accented letter never splits in two.
const segmenter = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;
/** Splits text into the characters people see, falling back to code points. */
export const graphemes = (text: string): string[] => (segmenter ? [...segmenter.segment(text)].map((s) => s.segment) : [...text]);

// Whitespace a line may break at. A no-break space stays inside its word.
const SPACE = /([^\S\u00a0\u2007\u202f]+)/;
/** Text cut where a line may break. Whitespace stays a string; a word becomes its graphemes, or one part `by` word. */
export const splitWords = (text: string, by: "char" | "word" = "char"): (string | string[])[] =>
    text.split(SPACE).filter(Boolean).map((t) => (SPACE.test(t) ? t : by === "word" ? [t] : graphemes(t)));

// The resolved track count of an auto-fill grid ("180px 180px 180px"), or 0 before layout or while hidden.
export function trackCount(grid: Element): number {
    const tracks = getComputedStyle(grid).gridTemplateColumns.split(" ").filter(Boolean);
    return tracks.length && tracks.every((t) => t.endsWith("px")) ? tracks.length : 0;
}

/** Stable non-negative hash of a name, so a seed picks the same look everywhere. */
export function nameHash(name: string): number {
    let h = 0;
    for (const c of name.toLowerCase()) h = (h * 31 + c.codePointAt(0)!) | 0;
    return Math.abs(h);
}

/** A small seeded random (mulberry32): the same seed gives the same numbers on every device. Changing it redraws every seed. */
export function seeded(seed: number) {
    return () => {
        seed = (seed + 0x6d2b79f5) | 0;
        let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
        return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
}

/** Runs onReset when the control's form resets: form.reset() fires no input event, so state kept beside the DOM follows it here. */
export function useFormReset(control: RefObject<{ form: HTMLFormElement | null } | null>, onReset: () => void) {
    // Every render, so a `form` attribute change or a control mounted later is picked up.
    useEffect(() => {
        const form = control.current?.form;
        if (!form) return;
        form.addEventListener("reset", onReset);
        return () => form.removeEventListener("reset", onReset);
    });
}

/** True for the first invalid control in its form, the only one the browser's own check would focus. */
export const firstInvalid = (control: HTMLInputElement) =>
    [...(control.form?.elements ?? [control])].find((el) => (el as HTMLInputElement).willValidate && !(el as HTMLInputElement).validity.valid) === control;

/** The url when it is http(s) or relative, else undefined: a link from model or user data must never run script. */
export function safeUrl(url: string | undefined): string | undefined {
    if (!url) return undefined;
    try {
        return /^https?:$/.test(new URL(url, "https://relative.invalid").protocol) ? url : undefined;
    } catch {
        return undefined;
    }
}

/** "a, b or c" in the reader's language, for a slot that cycles through words. */
export function wordList(words: string[], locale?: string | string[]) {
    try {
        return new Intl.ListFormat(locale, { type: "disjunction" }).format(words);
    } catch {
        return words.join(", ");
    }
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

/** How many trailing crumbs fit after the first one and the fold. All of them when `tail` reaches n - 1. */
export function fitTail(widths: number[], more: number, gap: number, available: number, maxItems: number) {
    const n = widths.length;
    const width = (tail: number) =>
        tail >= n - 1 ? sum(widths) + gap * (n - 1) : widths[0] + more + sum(widths.slice(n - tail)) + gap * (tail + 1);
    const all = n - 1;
    let tail = n <= maxItems ? all : Math.max(1, maxItems - 1);
    if (available <= 0) return tail;
    // 1px slack: the measured cells are fractional, clientWidth is rounded.
    while (tail > 1 && width(tail) > available + 1) tail--;
    // A fold wider than the whole trail (a short middle crumb) would flip back and forth.
    return n <= maxItems && tail < all && width(tail) >= width(all) ? all : tail;
}

/**
 * How many items fit in `available`. `ends[i]` is where item i ends with every item shown,
 * `more` the room the More button takes after the last shown item.
 */
export function fitCount(ends: number[], more: number, available: number) {
    const n = ends.length;
    // Half a pixel of slack: layout rounds, and a fit that flips on rounding would jitter.
    const fits = (size: number) => size <= available + 0.5;
    if (n === 0 || available <= 0 || fits(ends[n - 1])) return n;
    let k = n - 1;
    while (k > 0 && !fits(ends[k - 1] + more)) k--;
    return k;
}

/** One short vibration, the tick a gesture gives when it arms or commits. Does nothing where the device cannot vibrate. */
export const haptic = () => void navigator.vibrate?.(8);

/** A Date from a date, a timestamp or a string. A bare `YYYY-MM-DD` is that day where the user is, not midnight UTC. */
export function toDate(value: Date | number | string): Date {
    const day = typeof value === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
    return day ? new Date(+day[1], +day[2] - 1, +day[3]) : new Date(value);
}
