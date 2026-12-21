import { useSyncExternalStore } from "react";

import { useBeyondSettings } from "../settings/settings";

// Reduce-motion, read from the places it can come from: BeyondProvider's
// setting, the attributes on <html> that index.css styles off
// (data-reduce-motion forces it on, data-full-motion forces it off), and the
// OS preference.

const QUERY = "(prefers-reduced-motion: reduce)";

function read(): boolean {
    if (typeof document === "undefined") return false;
    const html = document.documentElement;
    // data-reduce-motion first: its CSS rules apply whatever else is set.
    if (html.hasAttribute("data-reduce-motion")) return true;
    if (html.hasAttribute("data-full-motion")) return false;
    return window.matchMedia?.(QUERY).matches ?? false;
}

function subscribe(onChange: () => void): () => void {
    const media = window.matchMedia?.(QUERY);
    media?.addEventListener("change", onChange);
    // The attributes are written by the app, not by the browser, so they need
    // their own observer: a media listener never fires for them.
    const observer = new MutationObserver(onChange);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-reduce-motion", "data-full-motion"] });
    return () => {
        media?.removeEventListener("change", onChange);
        observer.disconnect();
    };
}

export function useReduceMotion(): boolean {
    const { reduceMotion } = useBeyondSettings();
    const fromPage = useSyncExternalStore(subscribe, read, () => false);
    // The provider's value holds from the first render, before it writes <html>.
    return reduceMotion === "system" ? fromPage : reduceMotion === "on";
}
