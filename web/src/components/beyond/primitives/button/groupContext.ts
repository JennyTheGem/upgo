import { createContext, type ReactNode } from "react";

// Type-only, so this stays erased and there is no runtime cycle with Button.
import type { ButtonShape, ButtonSize, ButtonTone } from "./Button";

export type GroupType = "switcher" | "multi" | "actions";
export type GroupSemantics = "radio" | "tab";
export type GroupIndicator = "pill" | "fill" | "none";

// Its own module so Button and ButtonGroup can share it without importing each
// other.
export type GroupContextValue = {
    type: GroupType;
    semantics: GroupSemantics;
    indicator: GroupIndicator;
    /** Whether the group holds a selection at all, which decides the roving tabindex fallback. */
    hasSelection: boolean;
    /** True when a pill will really be drawn, so the active button drops its own fill
        instead of painting the accent twice. Reduce-motion turns this off. */
    usesPill: boolean;
    isActive: (value: string) => boolean;
    select: (value: string) => void;
    /** What the group's children fall back to, so a call site sets tone and size once. */
    defaults: { tone?: ButtonTone; shape?: ButtonShape; size?: ButtonSize; borderless?: boolean };
    /** The group owns the motion element, so a Button never imports the engine. */
    renderPill: (active: boolean) => ReactNode;
};

export const GroupContext = createContext<GroupContextValue | null>(null);

/** The one switcher look: small ghost segments joined in a row, no edges, the pill marking the pick. Spread it on every switcher (lint rule switcher-look). */
export const SWITCHER_LOOK = { tone: "ghost", size: "sm", attached: true, borderless: true } as const;
