import { useEffect, useRef, useSyncExternalStore } from "react";

import { isHidden, onVisibility } from "../../animate/loopGate";
import type { Status } from "../../state/status";

export type TabTask = { id: string; label: string; status: Status; progress?: number };

export type HiddenTabOptions = {
    /** While the tab is hidden, the work shows in its title: "42% Uploading - Title". */
    title?: boolean;
    /** A system notification when work ends while the tab is hidden. */
    notify?: boolean;
    successLabel: string;
    errorLabel: string;
};

const canNotify = () => typeof Notification !== "undefined";
let asked = false;

/**
 * Keeps work visible while the tab is away: progress in the page title, and a system notification when a
 * task ends. Permission is asked once, only during the press that started the work, never on load.
 * Returns whether the tab is hidden.
 */
export function useHiddenTab(tasks: readonly TabTask[], { title = false, notify = false, successLabel, errorLabel }: HiddenTabOptions): boolean {
    const hidden = useSyncExternalStore(onVisibility, isHidden, () => false);
    const outcome = (s: Status) => (s === "success" ? successLabel : s === "error" ? errorLabel : "");
    const lead = tasks.find((t) => t.status === "loading") ?? tasks[0];
    const percent = lead?.status === "loading" && lead.progress != null ? `${Math.round(Math.min(1, Math.max(0, lead.progress)) * 100)}% ` : "";
    const text = title && hidden && lead ? `${outcome(lead.status) ? `${outcome(lead.status)}: ` : percent}${lead.label}` : null;

    // The page's own title comes back exactly, unless the app changed it meanwhile.
    useEffect(() => {
        if (text == null) return;
        const original = document.title;
        document.title = `${text} - ${original}`;
        const written = document.title;
        return () => {
            if (document.title === written) document.title = original;
        };
    }, [text]);

    // Counted, so a task started by a press while another runs still gets its ask.
    const running = tasks.filter((t) => t.status === "loading").length;
    useEffect(() => {
        if (!notify || !running || asked || !canNotify() || Notification.permission !== "default" || !navigator.userActivation?.isActive) return;
        asked = true;
        void Notification.requestPermission();
    }, [notify, running]);

    const was = useRef(new Map<string, Status>());
    useEffect(() => {
        for (const t of tasks) {
            const word = outcome(t.status);
            if (!notify || !word || was.current.get(t.id) !== "loading" || !isHidden() || !canNotify() || Notification.permission !== "granted") continue;
            try {
                const note = new Notification(`${word}: ${t.label}`, { tag: t.id });
                note.onclick = () => {
                    window.focus();
                    note.close();
                };
            } catch {
                // Some mobile browsers only notify through a service worker.
            }
        }
        was.current = new Map(tasks.map((t) => [t.id, t.status]));
    });

    return hidden;
}
