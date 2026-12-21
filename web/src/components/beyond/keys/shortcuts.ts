import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { useBeyondSettings } from "../settings/settings";

export type ShortcutOptions = {
    /** What it does, in sentence case: "Open the command menu". Only labelled shortcuts are listed. */
    label?: string;
    /** The heading it is listed under: "Files". */
    group?: string;
    /** False unregisters it. Defaults to true. */
    enabled?: boolean;
    /** Also fires while focus is in a text field. Off by default, so the key types instead. */
    allowInInputs?: boolean;
    /** Also fires while a modal dialog is open. Off by default, the page under a modal is inert. */
    overModal?: boolean;
    /** Defaults to true: the browser's own action for the keys is cancelled. */
    preventDefault?: boolean;
};

/** A registered shortcut as the list shows it. */
export type ShortcutInfo = { keys: string; label: string; group?: string };

type Entry = ShortcutInfo & {
    id: number;
    options: ShortcutOptions;
    handler: { current: (event: KeyboardEvent) => void };
};

const MODS: Record<string, "mod" | "ctrl" | "meta" | "alt" | "shift"> = {
    mod: "mod", ctrl: "ctrl", control: "ctrl", meta: "meta", cmd: "meta", command: "meta", alt: "alt", option: "alt", opt: "alt", shift: "shift",
};
const NAMES: Record<string, string> = {
    esc: "escape", space: " ", return: "enter", del: "delete", plus: "+",
    up: "arrowup", down: "arrowdown", left: "arrowleft", right: "arrowright",
};
// Physical keys, for when a modifier changes the character typed (Option+K on a Mac types "˚").
const CODES: Record<string, string> = {
    "/": "Slash", ".": "Period", ",": "Comma", ";": "Semicolon", "'": "Quote", "[": "BracketLeft", "]": "BracketRight",
    "-": "Minus", "=": "Equal", "`": "Backquote", "\\": "Backslash",
};
const NOT_TYPED = new Set(["checkbox", "radio", "button", "submit", "reset", "range", "color", "file", "image"]);

/** True on a Mac, where Mod is Command. The same test Kbd draws its caps with. */
export const isCommandPlatform = () => {
    if (typeof navigator === "undefined") return false;
    const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
    return /^mac/i.test(nav.userAgentData?.platform || nav.platform || "");
};

/** "mod+shift+k" to its modifiers and key. A trailing "+" is the plus key. */
function parse(keys: string, command: boolean) {
    const mods = { ctrl: false, meta: false, alt: false, shift: false };
    let key = "";
    for (const raw of keys.toLowerCase().match(/\+$|[^+]+/g) ?? []) {
        const part = raw.trim();
        const mod = MODS[part];
        if (mod === "mod") mods[command ? "meta" : "ctrl"] = true;
        else if (mod) mods[mod] = true;
        else key = NAMES[part] ?? part;
    }
    return { key, ...mods };
}

/** One key that types a character, with no Ctrl, Alt or Command. The provider's keyShortcuts setting turns these off (WCAG 2.1.4). */
export function isCharacterKey(keys: string) {
    const c = parse(keys, false);
    return c.key.length === 1 && !c.ctrl && !c.meta && !c.alt;
}

type KeyLike = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;

/** True when `event` presses `keys`. Mod is Command on a Mac and Control elsewhere. */
export function matchShortcut(keys: string, event: KeyLike, command = isCommandPlatform()): boolean {
    const c = parse(keys, command);
    if (!c.key || event.ctrlKey !== c.ctrl || event.metaKey !== c.meta || event.altKey !== c.alt) return false;
    // Autofill sends keydown with no key.
    const typed = (event.key ?? "").toLowerCase();
    // "?" is whatever Shift gives on this layout, so Shift is not compared for a symbol.
    if (c.key.length === 1 && !/[a-z0-9]/.test(c.key) && !c.shift && typed === c.key) return true;
    if (event.shiftKey !== c.shift) return false;
    if (typed === c.key) return true;
    const code = /^[a-z]$/.test(c.key) ? `Key${c.key.toUpperCase()}` : /^\d$/.test(c.key) ? `Digit${c.key}` : CODES[c.key];
    const altered = typed.length === 1 && (c.alt || c.shift || typed > "~");
    return altered && code !== undefined && event.code === code;
}

const canonical = (keys: string, command: boolean) => {
    const c = parse(keys, command);
    return `${+c.ctrl}${+c.meta}${+c.alt}${+c.shift}${c.key}`;
};

/** True when two shortcuts press the same keys: "mod+k" and "ctrl+k" off a Mac. */
export const sameShortcut = (a: string, b: string, command = isCommandPlatform()) => canonical(a, command) === canonical(b, command);

type ModLike = Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;

/** The modifiers held, as shortcut parts: the primary one as "mod", so a binding works on both platforms. */
export function modifiersOf(event: ModLike, command = isCommandPlatform()): string[] {
    const primary = command ? event.metaKey : event.ctrlKey;
    const other = command ? event.ctrlKey : event.metaKey;
    return [primary && "mod", other && (command ? "ctrl" : "meta"), event.altKey && "alt", event.shiftKey && "shift"].filter((m): m is string => !!m);
}

const BY_CODE = Object.fromEntries(Object.entries(CODES).map(([char, code]) => [code, char]));
const KEY_NAMES: Record<string, string> = {
    " ": "space", escape: "esc", arrowup: "up", arrowdown: "down", arrowleft: "left", arrowright: "right", "+": "plus",
};
const SKIP = new Set(["control", "meta", "alt", "shift", "altgraph", "capslock", "os", "fn", "dead", "process", "unidentified", "compose"]);

/**
 * A key press as a shortcut that `matchShortcut` and Kbd read back: "mod+shift+k", "alt+/", "?".
 * Letters and digits come from the physical key, so Option or another layout still records the key.
 * Null for a modifier alone, a dead key or IME input.
 */
export function shortcutOf(event: KeyLike, command = isCommandPlatform()): string | null {
    const raw = event.key ?? "";
    const lower = raw.toLowerCase();
    const letter = /^Key([A-Z])$/.exec(event.code)?.[1] ?? /^Digit(\d)$/.exec(event.code)?.[1];
    if ((!letter && (!raw || SKIP.has(lower))) || (event as KeyboardEvent).isComposing) return null;
    let key = letter?.toLowerCase();
    let shift = event.shiftKey;
    if (!key && raw.length > 1) key = KEY_NAMES[lower] ?? lower;
    // Option types another character, so the physical key names it.
    else if (!key && event.altKey) key = BY_CODE[event.code] ?? lower;
    else if (!key) {
        key = KEY_NAMES[raw] ?? lower;
        // A symbol Shift typed is its own key: "?", not "shift+/".
        if (raw !== " " && !/[a-z0-9]/.test(lower)) shift = false;
    }
    const { ctrlKey, metaKey, altKey } = event;
    return [...modifiersOf({ ctrlKey, metaKey, altKey, shiftKey: shift }, command), key].join("+");
}

/** True when keys pressed on `target` type text: a text field, select or contenteditable. */
export const isTyping = (target: EventTarget | null) =>
    target instanceof HTMLElement &&
    (target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        (target instanceof HTMLInputElement && !NOT_TYPED.has(target.type)) ||
        target.closest("[contenteditable]:not([contenteditable='false'])") !== null);

let entries: Entry[] = [];
let listed: ShortcutInfo[] = [];
let lastId = 0;
const watchers = new Set<() => void>();

function onKey(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing || event.repeat) return;
    const typing = isTyping(event.target);
    const modal = document.querySelector("[aria-modal='true']") !== null;
    const command = isCommandPlatform();
    // Newest first: a panel's shortcut wins over the page's for the same keys.
    for (let i = entries.length - 1; i >= 0; i--) {
        const { keys, options, handler } = entries[i];
        if ((typing && !options.allowInInputs) || (modal && !options.overModal) || !matchShortcut(keys, event, command)) continue;
        if (options.preventDefault !== false) event.preventDefault();
        handler.current(event);
        return;
    }
}

function write(next: Entry[]) {
    if (!entries.length && next.length) window.addEventListener("keydown", onKey);
    if (entries.length && !next.length) window.removeEventListener("keydown", onKey);
    entries = next;
    // Each set of keys once, as the newest registration for them: the one that fires.
    const seen = new Set<string>();
    const command = isCommandPlatform();
    listed = entries
        .slice()
        .reverse()
        .filter((e) => {
            const id = canonical(e.keys, command);
            if (seen.has(id)) return false;
            seen.add(id);
            return e.label !== "";
        })
        .reverse()
        .map(({ keys, label, group }) => ({ keys, label, group }));
    watchers.forEach((w) => w());
}

const subscribe = (watcher: () => void) => {
    watchers.add(watcher);
    return () => {
        watchers.delete(watcher);
    };
};
const NONE: ShortcutInfo[] = [];

/** Every labelled shortcut registered and enabled right now, in the order they were first rendered. */
export function useShortcuts(): ShortcutInfo[] {
    return useSyncExternalStore(subscribe, () => listed, () => NONE);
}

/**
 * Runs `handler` when `keys` ("mod+k", "shift+/", "?", "g") are pressed anywhere on the page,
 * and lists the shortcut for ShortcutHelp while mounted. Keys typed into a text field and keys
 * pressed under a modal are left alone unless the options say otherwise.
 */
export function useShortcut(keys: string, handler: (event: KeyboardEvent) => void, options: ShortcutOptions = {}): void {
    const { label = "", group, enabled = true, allowInInputs, overModal, preventDefault } = options;
    const { keyShortcuts } = useBeyondSettings();
    const [id] = useState(() => ++lastId);
    const latest = useRef(handler);
    useEffect(() => {
        latest.current = handler;
    });
    const active = enabled && (keyShortcuts || !isCharacterKey(keys));

    useEffect(() => {
        if (!active) return;
        const entry: Entry = { id, keys, label, group, options: { allowInInputs, overModal, preventDefault }, handler: latest };
        write([...entries.filter((e) => e.id !== id), entry].sort((a, b) => a.id - b.id));
        return () => write(entries.filter((e) => e.id !== id));
    }, [id, active, keys, label, group, allowInInputs, overModal, preventDefault]);
}
