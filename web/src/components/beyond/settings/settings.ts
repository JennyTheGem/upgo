import { createContext, useContext } from "react";

/** "system" follows the OS, "on" always reduces, "off" keeps full motion even when the OS asks for less. */
export type ReduceMotion = "system" | "on" | "off";

export type BeyondSettings = {
    /** Spacing multiplier for every padding and gap token. */
    density: number;
    /** Surface blur in px. */
    blur: number;
    /** 2 plays every animation twice as fast, 0.5 at half speed. */
    animationSpeed: number;
    reduceMotion: ReduceMotion;
    highContrast: boolean;
    reduceTransparency: boolean;
    /** A bold focus ring on every focus, not only keyboard focus. */
    focusIndicators: boolean;
    /** Single key shortcuts, such as Input's `shortcut`. false turns them off (WCAG 2.1.4). */
    keyShortcuts: boolean;
    /** Multiplies every rem size, so text grows without browser zoom. 1.25 is a quarter larger. */
    textSize: number;
    /** More line height, letter, word and paragraph spacing, as a reading aid (WCAG 1.4.12). */
    textSpacing: boolean;
};

/** What components see without a provider: the index.css defaults. */
export const DEFAULT_SETTINGS: BeyondSettings = {
    density: 1,
    blur: 20,
    animationSpeed: 1,
    reduceMotion: "system",
    highContrast: false,
    reduceTransparency: false,
    focusIndicators: false,
    keyShortcuts: true,
    textSize: 1,
    textSpacing: false,
};

export const SettingsContext = createContext<BeyondSettings>(DEFAULT_SETTINGS);

export function useBeyondSettings(): BeyondSettings {
    return useContext(SettingsContext);
}

/** A change to some settings, or null to drop every change and go back to the provider's props. */
export type SettingsUpdate = (patch: Partial<BeyondSettings> | null) => void;

export const SettingsUpdateContext = createContext<SettingsUpdate>(() => {
    if (import.meta.env.DEV) console.warn("useSetBeyondSettings: no BeyondProvider above, so the change goes nowhere.");
});

/** Changes settings from inside the app, such as a settings screen. Kept across reloads when the provider has `persist`. Targets the nearest provider. */
export function useSetBeyondSettings(): SettingsUpdate {
    return useContext(SettingsUpdateContext);
}
