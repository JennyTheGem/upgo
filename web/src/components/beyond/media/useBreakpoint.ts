import { useCallback, useMemo, useSyncExternalStore } from "react";

/**
 * Whether a media query matches, kept current. `initial` is the answer on the server and during
 * hydration, so a server render can guess what most visitors match and not flip after load.
 */
export function useMedia(query: string, initial = false): boolean {
    const subscribe = useCallback(
        (change: () => void) => {
            const list = window.matchMedia(query);
            list.addEventListener("change", change);
            return () => list.removeEventListener("change", change);
        },
        [query],
    );
    return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => initial);
}

/** Breakpoint names mapped to the viewport width, in px, where each starts. */
export const BREAKPOINTS = { phone: 0, tablet: 641, desktop: 1025 } as const;

export type Breakpoint = keyof typeof BREAKPOINTS;

/** The widest breakpoint the viewport has reached. The narrowest on the server, mobile first. */
export function useBreakpoint(): Breakpoint;
export function useBreakpoint<K extends string>(breakpoints: Record<K, number>): K;
export function useBreakpoint(breakpoints: Record<string, number> = BREAKPOINTS): string {
    // A string key, so an inline object does not resubscribe on every render.
    const key = JSON.stringify(Object.entries(breakpoints).sort((a, b) => b[1] - a[1]));
    const sorted = useMemo(() => JSON.parse(key) as [string, number][], [key]);
    const subscribe = useCallback(
        (change: () => void) => {
            const lists = sorted.map(([, min]) => window.matchMedia(`(min-width: ${min}px)`));
            lists.forEach((list) => list.addEventListener("change", change));
            return () => lists.forEach((list) => list.removeEventListener("change", change));
        },
        [sorted],
    );
    const read = (match: (min: number) => boolean) => (sorted.find(([, min]) => match(min)) ?? sorted[sorted.length - 1])[0];
    return useSyncExternalStore(
        subscribe,
        () => read((min) => min <= 0 || window.matchMedia(`(min-width: ${min}px)`).matches),
        () => read(() => false),
    );
}
