import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

import { AnimatePresence, motion } from "../../animate/motion";
import { useSprings } from "../../animate/springs";
import { usePortalTarget } from "../../overlay/portalTarget";
import { announce } from "../../state/announce";
import { STATUS_DWELL, type Status } from "../../state/status";
import { cx } from "../../utils";
import PixelGlyph from "../pixelGlyph/PixelGlyph";
import { pixelPresetFor } from "../pixelGlyph/pixelPresets";
import ActivityIsland, { elapsedText } from "./ActivityIsland";
import { getTasks, island, registerHost, subscribe, type IslandTask } from "./islandQueue";
import { useHiddenTab } from "./useHiddenTab";

export type IslandHostProps = {
    /** Edge hangs from the top of the window, float is a pill a little below it. */
    placement?: "edge" | "float";
    /** Milliseconds a success stays before it leaves; null keeps it. A task's own closeAfter wins. Errors stay until dismissed. */
    closeAfter?: number | null;
    /** Milliseconds each waiting task shows in the bubble before the next. */
    cycleEvery?: number;
    /** While the tab is hidden, the work shows in the page title: "42% Uploading - Title". */
    tabTitle?: boolean;
    /** A system notification when a task ends while the tab is hidden. Permission is asked during the press that started it. */
    notify?: boolean;
    successLabel?: string;
    errorLabel?: string;
    attentionLabel?: string;
    dismissLabel?: string;
    /** The bubble's accessible name: the task it shows and how many more wait. */
    bubbleLabel?: (task: IslandTask, more: number) => string;
    formatElapsed?: (seconds: number) => string;
    className?: string;
};

const noSubscribe = () => () => {};
const moreText = (task: IslandTask, more: number) => (more ? `${task.label}, ${more} more` : task.label);

/** island.start() and island.track() from anywhere, plus the tasks running now. */
export function useIsland() {
    const tasks = useSyncExternalStore(subscribe, getTasks, getTasks);
    return { tasks, ...island };
}

type BubbleProps = { task: IslandTask; more: number; name: string; formatElapsed: (seconds: number) => string; onPress: () => void };

/** A waiting task beside the pill: its glyph, its time and how many more wait. */
function Bubble({ task, more, name, formatElapsed, onPress }: BubbleProps) {
    const springs = useSprings();
    const loading = task.status === "loading";
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        if (!loading) return;
        const t = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(t);
    }, [loading]);
    const glyph = task.status === "success" ? "success" : task.status === "error" ? "error" : task.attention ? "asking" : (task.activity ?? pixelPresetFor(task.label) ?? "reading");
    return (
        <motion.button
            type="button"
            className="beyIsland-bubble"
            aria-label={name}
            data-status={task.status}
            data-attention={(task.attention && loading) || undefined}
            initial={{ opacity: 0, scale: 0.4 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.4 }}
            transition={springs.notch}
            onClick={onPress}
        >
            <PixelGlyph preset={glyph} cells={4} size="1.1em" label="" className="beyIsland-glyph" />
            <span className="beyIsland-elapsed">{formatElapsed(Math.max(0, Math.floor(((task.endedAt ?? (loading ? now : task.startedAt)) - task.startedAt) / 1000)))}</span>
            {more > 0 && <span className="beyIsland-more">+{more}</span>}
        </motion.button>
    );
}

/**
 * Shows island.track() and island.start() tasks in an Activity Island at the top of the window. The first
 * task is the main pill; a second splits off as a bubble beside it, more show +N and take turns in it, and
 * a press on the bubble brings its task to the pill. Mount once near the root, or hand it to BeyondProvider.
 */
export function IslandHost({
    placement = "edge",
    closeAfter = STATUS_DWELL.success,
    cycleEvery = 3000,
    tabTitle = false,
    notify = false,
    successLabel = "Done",
    errorLabel = "Failed",
    attentionLabel = "Needs you",
    dismissLabel = "Dismiss",
    bubbleLabel = moreText,
    formatElapsed = elapsedText,
    className,
}: IslandHostProps) {
    const tasks = useSyncExternalStore(subscribe, getTasks, getTasks);
    const portalTarget = usePortalTarget();
    const client = useSyncExternalStore(noSubscribe, () => true, () => false);
    const springs = useSprings();
    const [pointed, setPointed] = useState(false);
    const [focused, setFocused] = useState(false);
    const hidden = useHiddenTab(tasks, { title: tabTitle, notify, successLabel, errorLabel });

    useEffect(registerHost, []);

    // The pill shows the task picked from the bubble, else one waiting on the user, else the first.
    const [picked, setPicked] = useState<string | null>(null);
    const asking = tasks.find((t) => t.attention && t.status === "loading");
    const [askedBy, setAskedBy] = useState(asking?.id);
    if (askedBy !== asking?.id) {
        setAskedBy(asking?.id);
        if (asking) setPicked(null);
    }
    const main = tasks.find((t) => t.id === picked) ?? asking ?? tasks[0];
    // The last task stays drawn while the island folds away.
    const [last, setLast] = useState(main);
    if (main && main !== last) setLast(main);
    if (!main && (pointed || focused)) {
        setPointed(false);
        setFocused(false);
    }

    // The bubble takes turns through the waiting tasks, held while read, hidden or under reduce motion.
    const others = tasks.filter((t) => t !== main);
    const [bubbleId, setBubbleId] = useState<string | undefined>();
    const at = Math.max(0, others.findIndex((t) => t.id === bubbleId));
    const shown: IslandTask | undefined = others[at];
    const after = others[(at + 1) % others.length]?.id;
    const cycling = others.length > 1 && !pointed && !focused && !hidden && !springs.reduceMotion;
    useEffect(() => {
        if (!cycling) return;
        const t = window.setTimeout(() => setBubbleId(after), cycleEvery);
        return () => window.clearTimeout(t);
    }, [cycling, after, cycleEvery, shown?.id]);
    // A press brings the bubble's task to the pill and moves the bubble on, so presses walk through them all.
    const bring = (task: IslandTask) => {
        const i = tasks.indexOf(task);
        setPicked(task.id);
        setBubbleId([...tasks.slice(i + 1), ...tasks.slice(0, i)][0]?.id);
    };

    // A success leaves after its time, counted again once nobody reads it and the tab is back.
    const paused = pointed || focused || hidden;
    const resumed = useRef(0);
    useEffect(() => {
        if (!paused) resumed.current = Date.now();
    }, [paused]);
    useEffect(() => {
        if (paused) return;
        const timers = tasks.flatMap((t) => {
            const wait = t.closeAfter === undefined ? closeAfter : t.closeAfter;
            if (t.status !== "success" || wait == null || t.endedAt == null) return [];
            return [window.setTimeout(() => island.dismiss(t.id), Math.max(t.endedAt, resumed.current) + wait - Date.now())];
        });
        return () => timers.forEach((t) => window.clearTimeout(t));
    }, [tasks, paused, closeAfter]);

    // Every outcome is news, the pill's and the bubble's alike.
    const said = useRef(new Map<string, Status>());
    useEffect(() => {
        for (const t of tasks) {
            const word = t.status === "success" ? successLabel : t.status === "error" ? errorLabel : "";
            if (word && said.current.get(t.id) !== t.status) announce(`${word}: ${t.label}`);
        }
        said.current = new Map(tasks.map((t) => [t.id, t.status]));
    }, [tasks, successLabel, errorLabel]);

    if (!client || !last) return null;
    const task = main ?? last;
    const more = others.length - 1;
    const word = (t: IslandTask) => (t.status === "success" ? successLabel : t.status === "error" ? errorLabel : t.attention ? attentionLabel : "");
    const host = (
        <div className={cx("beyIslandHost", className)} data-placement={placement}>
            <ActivityIsland
                placement={placement}
                open={!!main}
                label={task.label}
                detail={task.detail}
                meta={task.meta}
                activity={task.activity}
                status={task.status}
                progress={task.progress}
                step={task.step}
                steps={task.steps}
                attention={task.attention}
                action={task.action}
                startedAt={task.startedAt}
                closeAfter={null}
                announceOutcome={false}
                onDismiss={task.status === "loading" ? undefined : () => island.dismiss(task.id)}
                dismissLabel={dismissLabel}
                successLabel={successLabel}
                errorLabel={errorLabel}
                attentionLabel={attentionLabel}
                formatElapsed={formatElapsed}
                aside={
                    <AnimatePresence initial={false}>
                        {shown && (
                            <Bubble
                                key="bubble"
                                task={shown}
                                more={more}
                                name={`${word(shown) ? `${word(shown)}: ` : ""}${bubbleLabel(shown, more)}`}
                                formatElapsed={formatElapsed}
                                onPress={() => bring(shown)}
                            />
                        )}
                    </AnimatePresence>
                }
                onPointerEnter={() => setPointed(true)}
                onPointerLeave={() => setPointed(false)}
                onFocus={() => setFocused(true)}
                onBlur={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false);
                }}
            />
        </div>
    );
    return createPortal(host, portalTarget ?? document.body);
}
