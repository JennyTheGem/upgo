import { useEffect, useRef, useState } from "react";

import { announce } from "../../state/announce";

/** "45s", or "1:30" from a minute up. */
export const formatCooldown = (seconds: number) =>
    seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/**
 * Counts `seconds` down after each `start()`, then announces `readyLabel`.
 * Each tick reads the clock against a fixed end, so a late timer never stretches the wait.
 */
export function useCooldown(seconds: number | undefined, onMount: boolean, readyLabel: string) {
    // Cooling from the first render, so an onMount cooldown never shows the ready button for a frame.
    const [left, setLeft] = useState(() => (onMount ? Math.max(0, Math.ceil(seconds ?? 0)) : 0));
    const timer = useRef<number | undefined>(undefined);
    const live = useRef(true);
    const ready = useRef(readyLabel);
    useEffect(() => {
        ready.current = readyLabel;
    });
    const total = seconds ?? 0;

    const start = () => {
        if (total <= 0 || !live.current) return;
        const end = Date.now() + total * 1000;
        const tick = () => {
            const ms = end - Date.now();
            if (ms <= 0) {
                setLeft(0);
                if (ready.current) announce(ready.current);
                return;
            }
            setLeft(Math.ceil(ms / 1000));
            // Wake on the next whole second, so the number changes on time.
            timer.current = window.setTimeout(tick, ms % 1000 || 1000);
        };
        window.clearTimeout(timer.current);
        tick();
    };
    useEffect(() => {
        live.current = true;
        if (onMount) start();
        return () => {
            live.current = false;
            window.clearTimeout(timer.current);
        };
        // Mount only: a cooldown already running is not restarted by a prop change.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    return { total, left, cooling: left > 0, start };
}
