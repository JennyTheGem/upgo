import { Fragment, useSyncExternalStore, type ComponentProps, type ReactNode } from "react";

import { cx } from "../../utils";
import "./kbd.css";

/** The keys that get a glyph or a fixed name. Anything else is drawn as written, capitalised. */
export type KbdKey =
    | "mod" | "meta" | "ctrl" | "alt" | "shift" | "enter" | "esc" | "tab" | "backspace" | "delete" | "space"
    | "up" | "down" | "left" | "right" | "plus";

/** The two key maps: glyphs where the primary modifier is Command, text names where it is Control. */
export type KbdPlatform = "command" | "control";

const ALIASES: Record<string, KbdKey> = {
    cmd: "meta", command: "meta", control: "ctrl", option: "alt", opt: "alt", return: "enter", escape: "esc",
    del: "delete", arrowup: "up", arrowdown: "down", arrowleft: "left", arrowright: "right", "+": "plus",
};

// [label, spoken name] per platform. A glyph never reaches a screen reader, its name does.
const KEYS: Record<Exclude<KbdKey, "mod">, Record<KbdPlatform, [string, string]>> = {
    meta: { command: ["⌘", "Command"], control: ["Meta", "Meta"] },
    ctrl: { command: ["⌃", "Control"], control: ["Ctrl", "Control"] },
    alt: { command: ["⌥", "Option"], control: ["Alt", "Alt"] },
    shift: { command: ["⇧", "Shift"], control: ["Shift", "Shift"] },
    enter: { command: ["↩", "Return"], control: ["↵", "Enter"] },
    esc: { command: ["Esc", "Escape"], control: ["Esc", "Escape"] },
    tab: { command: ["⇥", "Tab"], control: ["Tab", "Tab"] },
    backspace: { command: ["⌫", "Backspace"], control: ["Backspace", "Backspace"] },
    delete: { command: ["⌦", "Delete"], control: ["Del", "Delete"] },
    space: { command: ["Space", "Space"], control: ["Space", "Space"] },
    up: { command: ["↑", "Up arrow"], control: ["↑", "Up arrow"] },
    down: { command: ["↓", "Down arrow"], control: ["↓", "Down arrow"] },
    left: { command: ["←", "Left arrow"], control: ["←", "Left arrow"] },
    right: { command: ["→", "Right arrow"], control: ["→", "Right arrow"] },
    plus: { command: ["+", "Plus"], control: ["+", "Plus"] },
};

const COMMAND_PLATFORM = /^mac/i;
const noSubscribe = () => () => {};
const readPlatform = (): KbdPlatform => {
    const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
    return COMMAND_PLATFORM.test(nav.userAgentData?.platform || nav.platform || "") ? "command" : "control";
};

/** "mod+shift+k" to its keys. A trailing "+" is the plus key: "ctrl++". */
const splitKeys = (keys: string | string[]) =>
    (Array.isArray(keys) ? keys : (keys.match(/\+$|[^+]+/g) ?? [])).map((k) => k.trim()).filter(Boolean);

const capitalise = (key: string) => (key.length === 1 || /^f\d+$/i.test(key) ? key.toUpperCase() : key[0].toUpperCase() + key.slice(1));

export type KbdProps = {
    /** A combination such as `"mod+shift+k"`, or its keys as a list. Drawn as one cap per key. Takes over from children. */
    keys?: string | string[];
    /** The key map. Read from the browser when unset, and `"control"` on the server. */
    platform?: KbdPlatform;
    /** Drawn between caps. Defaults to nothing on the command map and `"+"` on the control map. */
    separator?: ReactNode;
    /** Replaces the label drawn on a key's cap. */
    labels?: Partial<Record<KbdKey, string>>;
    /** Replaces the name a screen reader reads for a key. */
    names?: Partial<Record<KbdKey, string>>;
} & ComponentProps<"kbd">;

/** A keycap, or a row of them for a shortcut. Static text, not a control. */
export default function Kbd({ keys, platform, separator, labels, names, className, children, ...rest }: KbdProps) {
    const detected = useSyncExternalStore(noSubscribe, readPlatform, () => "control" as const);
    const map = platform ?? detected;

    if (keys === undefined) {
        return <kbd className={cx("beyKbd", "beyKbd__cap", className)} {...rest}>{children}</kbd>;
    }

    const caps = splitKeys(keys).map((raw) => {
        const lower = raw.toLowerCase();
        let id = (ALIASES[lower] ?? lower) as KbdKey;
        if (id === "mod") id = map === "command" ? "meta" : "ctrl";
        const known = KEYS[id as Exclude<KbdKey, "mod">];
        if (!known) return { label: capitalise(raw), name: capitalise(raw) };
        return { label: labels?.[id] ?? known[map][0], name: names?.[id] ?? known[map][1] };
    });
    const between = separator === undefined ? (map === "command" ? null : "+") : separator;

    return (
        <kbd className={cx("beyKbd", className)} {...rest}>
            <span className="beyKbd__caps" aria-hidden="true">
                {caps.map((cap, i) => (
                    <Fragment key={i}>
                        {i > 0 && between != null && <span className="beyKbd__sep">{between}</span>}
                        <kbd className="beyKbd__cap">{cap.label}</kbd>
                    </Fragment>
                ))}
            </span>
            <span className="sr-only">{caps.map((cap) => cap.name).join("+")}</span>
        </kbd>
    );
}
