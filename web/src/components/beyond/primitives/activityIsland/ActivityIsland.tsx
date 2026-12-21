import { useEffect, useId, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";

import { CloseGlyph } from "../../icon/statusGlyphs";

import { AnimatePresence, animate, motion, motionValue } from "../../animate/motion";
import { heading } from "../../animate/release";
import { useSprings } from "../../animate/springs";
import { useLongPress } from "../../gesture/useLongPress";
import { announce } from "../../state/announce";
import { STATUS_DWELL, type Status } from "../../state/status";
import { cx, FOCUSABLE, mergeRef } from "../../utils";
import PixelGlyph from "../pixelGlyph/PixelGlyph";
import { pixelPresetFor, type PixelPresetName } from "../pixelGlyph/pixelPresets";
import { useHiddenTab } from "./useHiddenTab";
import "./activityIsland.css";

/** The Pixel Glyph preset the island shows: a built-in one or one added with definePixelPreset. */
export type IslandActivity = PixelPresetName;

/** Idle is a plain message, such as a notification: nothing runs and nothing ended. */
export type ActivityIslandStatus = Status;

export type IslandAction = { label: string; onClick: () => void };

export type ActivityIslandProps = {
    /** What is happening now: "Reading file". For a notification, its message. */
    label: string;
    /** The quiet line above it: "Read app-sidebar.tsx", or who a notification is from. */
    detail?: string;
    /** A figure after the detail: "219 lines". */
    meta?: string;
    /**
     * The Pixel Glyph preset it shows: reading, searching, thinking, uploading, alert and the rest. A change
     * blends one into the next. Defaults to the preset the label opens with ("Retrying" is retrying), else reading.
     */
    activity?: IslandActivity;
    /** In the glyph's place: an avatar, an app icon. null shows none. An outcome still draws its check or cross. */
    icon?: ReactNode;
    /** Loading runs the glyph, success and error draw a check or a cross in it, idle is a plain message that can fold away. */
    status?: ActivityIslandStatus;
    /** 0 to 1: a thin bar under the text that springs to each new value. */
    progress?: number;
    /** When the work should finish (ms or a Date): the time left beside the bar. Without it, estimated from progress and startedAt once both have settled. */
    eta?: number | Date;
    formatEta?: (seconds: number) => string;
    /** The step at work and how many there are: Step 3 of 7 on the quiet line. */
    step?: number;
    steps?: number;
    stepLabel?: (step: number, steps: number) => string;
    /** The agent waits on the user, such as for an approval: the glyph knocks, a ring circles the island, and it is announced once. */
    attention?: boolean;
    /** Read before the label while it waits on the user, and announced with it. */
    attentionLabel?: string;
    /** Milliseconds of loading before it shrinks to the glyph; a new label, a pointer or focus opens it again. null keeps it open. */
    compactAfter?: number | null;
    /** One button at the end of the main line: Open, Undo, Stop. */
    action?: IslandAction;
    /** Spoken when it opens with it or it changes, for news such as a notification. */
    announcement?: string;
    /** Edge hangs from the top of the positioned parent, float is a pill in the flow. */
    placement?: "edge" | "float";
    open?: boolean;
    /** When the work started (ms or a Date). Shows the time since, ticking while loading; idle shows none. */
    startedAt?: number | Date;
    /**
     * Milliseconds a success, or an idle message, stays before it folds away; null keeps it. Defaults to
     * 1200 for a success and to staying for idle. An error always stays. Waits while pointed at or focused.
     */
    closeAfter?: number | null;
    /** Runs when it folds itself away. */
    onClose?: () => void;
    /** Set, a close button ends the main line, Escape inside the island runs it too, and on the edge a touch swipe up does. */
    onDismiss?: () => void;
    /** What a press, Enter or a long press opens the island into: recent steps, the current file, a Stop button, an Approval Prompt. Without it the island does not open. */
    card?: ReactNode;
    /** Whether the card is open. Leave it out to let the island keep it. */
    expanded?: boolean;
    defaultExpanded?: boolean;
    onExpandedChange?: (expanded: boolean) => void;
    dismissLabel?: string;
    successLabel?: string;
    errorLabel?: string;
    /** False leaves announcing the outcome to the caller, such as a toast host that already speaks it. */
    announceOutcome?: boolean;
    formatElapsed?: (seconds: number) => string;
    /** Beside the pill, riding its edge as it springs: the island host's task bubble. */
    aside?: ReactNode;
    /** While the tab is hidden, the work shows in the page title: "42% Uploading - Title". */
    tabTitle?: boolean;
    /** A system notification when the work ends while the tab is hidden. Permission is asked during the press that started it. */
    notify?: boolean;
} & Omit<ComponentProps<"div">, "children">;

export const elapsedText = (s: number) => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`);
const etaText = (s: number) => `${elapsedText(s)} left`;
const stepText = (step: number, steps: number) => `Step ${step} of ${steps}`;
// An estimate shows once this much is done and this long has run, so the first jumpy guesses stay hidden.
const ETA_MIN_PROGRESS = 0.05;
const ETA_MIN_SECONDS = 3;
// A touch swipe up on the edge: travel before it counts, how far up a release must be heading to hide it,
// and how far a pull down can ever stretch.
const SLOP = 10;
const SWIPE = 28;
const PULL = 40;
const rubberband = (pull: number) => (pull * PULL * 0.55) / (PULL + 0.55 * pull);
const unrubber = (shown: number) => (shown * PULL) / (0.55 * (PULL - shown));
// The aside has its own buttons: a swipe or Escape there is not the island's.
const inAside = (e: Event) => !!(e.target as Element | null)?.closest?.(".beyIsland-aside");

/** Swaps text with a short rise, the old line leaving as the new one arrives. */
function Swap({ text, className }: { text: string; className: string }) {
    const springs = useSprings();
    return (
        <span className={cx("beyIsland-swap", className)}>
            <AnimatePresence initial={false} mode="popLayout">
                <motion.span
                    key={text}
                    className="beyIsland-text"
                    initial={{ opacity: 0, y: "0.5em" }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: "-0.5em" }}
                    transition={springs.roll}
                >
                    {text}
                </motion.span>
            </AnimatePresence>
        </span>
    );
}

/** A thin bar whose fill follows a retargeting spring. */
function Progress({ value, label }: { value: number; label: string }) {
    const springs = useSprings();
    const [fill] = useState(() => motionValue(value));
    useEffect(() => {
        if (springs.reduceMotion) return void fill.jump(value);
        const run = animate(fill, value, springs.chart);
        return () => run.stop();
    }, [value, fill, springs]);
    return (
        <span className="beyIsland-progress" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)}>
            <span className="beyIsland-track">
                <motion.span className="beyIsland-fill" style={{ scaleX: fill }} />
            </span>
        </span>
    );
}

/**
 * A dark pill that shows what is happening right now: an agent at work with a pixel glyph and the time it
 * has run, a transfer with its progress, or a notification with one action. It springs to the size of its
 * text, hangs from the top edge or floats, and turns into a check or a cross when the work ends.
 */
export default function ActivityIsland({
    label,
    detail,
    meta,
    activity: activityProp,
    icon,
    status = "loading",
    progress,
    eta,
    formatEta = etaText,
    step,
    steps,
    stepLabel = stepText,
    attention = false,
    attentionLabel = "Needs you",
    compactAfter = null,
    action,
    announcement,
    placement = "edge",
    open = true,
    startedAt,
    closeAfter,
    onClose,
    onDismiss,
    card,
    expanded: expandedProp,
    defaultExpanded = false,
    onExpandedChange,
    dismissLabel = "Dismiss",
    successLabel = "Done",
    errorLabel = "Failed",
    announceOutcome = true,
    formatElapsed = elapsedText,
    aside,
    tabTitle = false,
    notify = false,
    className,
    style,
    ref,
    onPointerEnter,
    onPointerLeave,
    onFocus,
    onBlur,
    ...rest
}: ActivityIslandProps) {
    const activity = activityProp ?? pixelPresetFor(label) ?? "reading";
    const springs = useSprings();
    const root = useRef<HTMLDivElement | null>(null);
    const content = useRef<HTMLDivElement | null>(null);
    const head = useRef<HTMLDivElement | null>(null);
    const loading = status === "loading";
    const outcome = status === "success" ? successLabel : status === "error" ? errorLabel : "";
    const asking = attention && !outcome;

    // A success or an idle message folds it away after closeAfter; a new status or label, a question, or opening it again brings it back.
    const [folded, setFolded] = useState(false);
    const key = `${status}|${label}|${asking}|${open}`;
    const [foldKey, setFoldKey] = useState(key);
    if (foldKey !== key) {
        setFoldKey(key);
        setFolded(false);
    }
    const [pointed, setPointed] = useState(false);
    const [focused, setFocused] = useState(false);
    const close = useRef(onClose);
    useEffect(() => {
        close.current = onClose;
    });
    const islandId = useId();
    const hidden = useHiddenTab(open && !folded ? [{ id: islandId, label, status, progress }] : [], { title: tabTitle, notify, successLabel, errorLabel });
    const wait = asking ? null : status === "success" ? (closeAfter === undefined ? STATUS_DWELL.success : closeAfter) : status === "idle" ? closeAfter : null;
    const shown = open && !folded;

    // The card: open while shown, folded again when the island closes.
    const [ownExpanded, setOwnExpanded] = useState(defaultExpanded);
    if (!shown && ownExpanded) setOwnExpanded(false);
    const expanded = !!card && shown && (expandedProp ?? ownExpanded);
    const setExpanded = (next: boolean) => {
        if (expandedProp === undefined) setOwnExpanded(next);
        onExpandedChange?.(next);
    };
    const cardId = useId();
    const triggerId = useId();
    const cardEl = useRef<HTMLDivElement | null>(null);
    const trigger = useRef<HTMLButtonElement | null>(null);
    const focusCard = useRef(false);
    const openCard = () => {
        focusCard.current = true;
        setExpanded(true);
    };
    const longPress = useLongPress(card && !expanded ? openCard : undefined);
    // Focus goes into the card when the trigger opens it, and back to the trigger when it folds. Without a
    // card the trigger is plain text, so focus inside then goes to the next button, or the head itself.
    // Closing with focus inside sends it back where it came from. Any button that goes away (the card, an
    // action) leaves focus in the island.
    const within = useRef(false);
    const cameFrom = useRef<HTMLElement | null>(null);
    useLayoutEffect(() => {
        const at = document.activeElement;
        if (!shown) {
            if (root.current?.contains(at) && cameFrom.current?.isConnected) cameFrom.current.focus({ preventScroll: true });
            within.current = false;
        } else if (expanded && focusCard.current) (cardEl.current?.querySelector<HTMLElement>(FOCUSABLE) ?? cardEl.current)?.focus({ preventScroll: true });
        else if (!expanded && (cardEl.current?.contains(at) || (within.current && !root.current?.contains(at)))) {
            const next = trigger.current ?? root.current?.querySelector<HTMLElement>(".beyIsland-main button");
            const h = head.current;
            if (next) next.focus({ preventScroll: true });
            else if (h) {
                h.tabIndex = -1;
                h.addEventListener("blur", () => h.removeAttribute("tabindex"), { once: true });
                h.focus({ preventScroll: true });
            }
        }
        focusCard.current = false;
    });

    // Escape from anywhere inside folds the card first, then closes it the way a dismissible message does.
    const latest = useRef({ expanded, setExpanded, onDismiss, startSwipe: (_: PointerEvent) => {} });
    // A swipe still under way when it unmounts lets go of the window.
    const endSwipe = useRef(() => {});
    useEffect(() => {
        const el = root.current;
        if (!el) return;
        const onKey = (e: KeyboardEvent) => {
            const { expanded: open, setExpanded: set, onDismiss: dismiss } = latest.current;
            if (e.key !== "Escape" || e.defaultPrevented || !(open || dismiss) || inAside(e)) return;
            e.preventDefault();
            if (open) set(false);
            else dismiss?.();
        };
        const onDown = (e: PointerEvent) => !inAside(e) && latest.current.startSwipe(e);
        el.addEventListener("keydown", onKey);
        el.addEventListener("pointerdown", onDown);
        return () => {
            el.removeEventListener("keydown", onKey);
            el.removeEventListener("pointerdown", onDown);
            endSwipe.current();
        };
    }, []);

    useEffect(() => {
        if (wait == null || !open || pointed || focused || expanded || hidden) return;
        const t = window.setTimeout(() => {
            setFolded(true);
            close.current?.();
        }, wait);
        return () => window.clearTimeout(t);
    }, [wait, label, open, pointed, focused, expanded, hidden]);

    // On a long run it shrinks to the glyph; a new label opens it again, and a pointer or focus peeks.
    const [compacted, setCompacted] = useState(false);
    const canCompact = compactAfter != null && loading && !asking && shown && !expanded && icon !== null;
    // A new label, or coming back from an outcome, a question or the card, waits the full time again.
    const compactKey = `${label}|${canCompact}`;
    const [compactFor, setCompactFor] = useState(compactKey);
    if (compactFor !== compactKey) {
        setCompactFor(compactKey);
        setCompacted(false);
    }
    useEffect(() => {
        if (!canCompact || compacted || pointed || focused) return;
        const t = window.setTimeout(() => setCompacted(true), compactAfter);
        return () => window.clearTimeout(t);
    }, [canCompact, compacted, compactAfter, pointed, focused, label]);
    const compact = canCompact && compacted && !pointed && !focused;

    // The body springs to the size of its content from wherever it is, and folds into the top when closed.
    const [size] = useState(() => ({ w: motionValue(0), h: motionValue(0) }));
    const [measured, setMeasured] = useState(false);
    const shownNow = useRef(shown);
    const fit = useRef<(jump: boolean) => void>(() => {});
    useLayoutEffect(() => {
        shownNow.current = shown;
        fit.current = (jump) => {
            const el = content.current;
            if (!el?.offsetWidth) return;
            const w = el.offsetWidth * (shownNow.current ? 1 : 0.6);
            const h = shownNow.current ? el.offsetHeight : 0;
            root.current?.style.setProperty("--bey-isl-head", `${head.current?.offsetHeight ?? 0}px`);
            if (jump || springs.reduceMotion) {
                size.w.jump(w);
                size.h.jump(h);
            } else {
                animate(size.w, w, springs.notch);
                animate(size.h, h, springs.notch);
            }
        };
    });
    useLayoutEffect(() => {
        const el = content.current;
        if (!el || typeof ResizeObserver === "undefined" || !el.offsetWidth) return;
        fit.current(true);
        setMeasured(true);
        const observer = new ResizeObserver(() => fit.current(false));
        observer.observe(el);
        return () => observer.disconnect();
    }, []);
    useLayoutEffect(() => {
        fit.current(false);
    }, [shown, expanded]);
    useEffect(() => {
        // Seeded, so an island that mounts closed folds its shoulders too.
        const set = (v: number) => root.current?.style.setProperty("--bey-isl-h", `${v}px`);
        set(size.h.get());
        return size.h.on("change", set);
    }, [size]);

    // With an aside, the pill and the aside centre as a pair: the pill springs aside by half its width.
    const asideRef = useRef<HTMLDivElement | null>(null);
    const [shift] = useState(() => motionValue(0));
    useEffect(() => shift.on("change", (v) => root.current?.style.setProperty("--bey-isl-shift", `${v}px`)), [shift]);
    const hasAside = aside != null;
    useLayoutEffect(() => {
        const el = asideRef.current;
        const to = () => (el ? el.offsetWidth / 2 : 0);
        if (!el || typeof ResizeObserver === "undefined") {
            if (springs.reduceMotion) shift.jump(to());
            else animate(shift, to(), springs.notch);
            return;
        }
        const observer = new ResizeObserver(() => {
            if (springs.reduceMotion) shift.jump(to());
            else animate(shift, to(), springs.notch);
        });
        observer.observe(el);
        return () => observer.disconnect();
    }, [hasAside, shift, springs]);

    // A touch swipe up on the edge hides it (or folds the card), decided from where the release is heading.
    // The finger moves it 1:1, a grab mid glide starts from where it is, and a hidden island drops back in from there.
    const [y] = useState(() => motionValue(0));
    useEffect(() => y.on("change", (v) => root.current?.style.setProperty("--bey-isl-y", `${v}px`)), [y]);
    const swipeable = placement === "edge" && shown && (!!onDismiss || expanded);
    const swiped = useRef(false);
    const [flung, setFlung] = useState(0);
    useEffect(() => {
        if (shown && y.get() !== 0) animate(y, 0, springs.notch);
    }, [shown, flung, y, springs]);
    const startSwipe = (e: PointerEvent) => {
        swiped.current = false;
        if (!swipeable || e.pointerType !== "touch" || !e.isPrimary) return;
        y.stop();
        const at = y.get();
        const from = at > 0 ? unrubber(at) : at;
        const id = e.pointerId;
        let x0 = e.clientX;
        let y0 = e.clientY;
        let claimed = false;
        const move = (m: PointerEvent) => {
            if (m.pointerId !== id) return;
            if (!claimed) {
                const dx = m.clientX - x0, dy = m.clientY - y0;
                if (Math.max(Math.abs(dx), Math.abs(dy)) <= SLOP) return;
                if (Math.abs(dx) > Math.abs(dy)) return stop(true);
                claimed = true;
                y0 += Math.sign(dy) * SLOP;
                x0 = m.clientX;
            }
            const travel = from + m.clientY - y0;
            y.set(travel > 0 ? rubberband(travel) : travel);
        };
        const up = (u: PointerEvent) => {
            if (u.pointerId !== id) return;
            stop(!claimed);
            if (!claimed) return;
            // The click after the lift, if any, comes at once; a later key press is a press.
            swiped.current = true;
            window.setTimeout(() => (swiped.current = false), 300);
            const pos = y.get();
            const velocity = u.type === "pointercancel" ? 0 : y.getVelocity();
            const release = { ...springs.release, velocity };
            const { expanded: open, setExpanded: set, onDismiss: dismiss } = latest.current;
            if (heading(pos, velocity) >= -SWIPE || !(open || dismiss)) return void animate(y, 0, release);
            if (open) {
                set(false);
                return void animate(y, 0, release);
            }
            animate(y, -(root.current?.offsetHeight ?? 0), release);
            dismiss?.();
            setFlung((f) => f + 1);
        };
        // A press that never became a swipe lets a caught glide go on to rest.
        const stop = (settle = false) => {
            if (settle && y.get() !== 0) animate(y, 0, springs.release);
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
            window.removeEventListener("pointercancel", up);
        };
        endSwipe.current();
        endSwipe.current = stop;
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
        window.addEventListener("pointercancel", up);
    };
    useLayoutEffect(() => {
        latest.current = { expanded, setExpanded, onDismiss, startSwipe };
    });

    // Elapsed and remaining time, ticking once a second while it works.
    const start = startedAt == null ? null : +startedAt;
    const end = eta == null ? null : +eta;
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        if ((start == null && end == null) || !loading) return;
        const t = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(t);
    }, [start, end, loading]);
    const elapsed = start == null || status === "idle" ? null : Math.max(0, Math.floor((now - start) / 1000));
    const ran = start == null ? 0 : (now - start) / 1000;
    const done = progress == null ? 0 : Math.min(1, Math.max(0, progress));
    const left = !loading ? null : end != null ? (end - now) / 1000 : done >= ETA_MIN_PROGRESS && done < 1 && ran >= ETA_MIN_SECONDS ? (ran * (1 - done)) / done : null;
    const leftText = left != null && left >= 1 ? formatEta(Math.ceil(left)) : null;
    const stepShown = step != null && steps != null && steps >= 1 ? stepLabel(Math.min(Math.round(steps), Math.max(1, Math.round(step))), Math.round(steps)) : null;

    // The outcome is news; the work in between is on screen, so busy agents stay quiet.
    const said = useRef(status);
    useEffect(() => {
        if (said.current === status) return;
        said.current = status;
        if (outcome && announceOutcome) announce(`${outcome}: ${label}`);
    }, [status, outcome, label, announceOutcome]);

    // Waiting on the user is news, spoken once each time it starts.
    const asked = useRef(false);
    useEffect(() => {
        if (!asking) asked.current = false;
        if (!asking || !shown || asked.current) return;
        asked.current = true;
        announce(`${attentionLabel}: ${label}`);
    }, [asking, shown, attentionLabel, label]);

    // An announcement is spoken when it shows, and again when it changes.
    const spoken = useRef("");
    useEffect(() => {
        if (!shown) spoken.current = "";
        if (!shown || !announcement || announcement === spoken.current) return;
        spoken.current = announcement;
        announce(announcement);
    }, [shown, announcement]);

    const Trigger = card ? "button" : "span";
    const glyph: PixelPresetName = status === "success" ? "success" : status === "error" ? "error" : asking ? "asking" : activity;

    return (
        <div
            {...rest}
            ref={mergeRef(root, ref)}
            className={cx("beyIsland", className)}
            data-placement={placement}
            data-status={status}
            data-activity={activity}
            data-open={shown}
            data-attention={asking || undefined}
            data-compact={compact || undefined}
            data-expanded={expanded || undefined}
            data-swipe={swipeable || undefined}
            inert={!shown || undefined}
            style={style}

            onPointerEnter={(e) => {
                setPointed(true);
                onPointerEnter?.(e);
            }}
            onPointerLeave={(e) => {
                setPointed(false);
                onPointerLeave?.(e);
            }}
            onFocus={(e) => {
                const from = e.relatedTarget;
                if (!within.current && from instanceof HTMLElement && from.isConnected && !e.currentTarget.contains(from)) cameFrom.current = from;
                within.current = true;
                setFocused(true);
                onFocus?.(e);
            }}
            onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget)) {
                    // A focused node taken out of the page may blur on its way; focus is still ours to place.
                    if (e.target.isConnected) within.current = false;
                    setFocused(false);
                }
                onBlur?.(e);
            }}
        >
            <motion.div className="beyIsland-body" style={measured ? { width: size.w, height: size.h } : undefined}>
                <div ref={content} className="beyIsland-content">
                    <div ref={head} className="beyIsland-head">
                        {(detail || meta || stepShown) && (
                            <div className="beyIsland-detail">
                                {detail && <Swap text={detail} className="beyIsland-detailText" />}
                                {meta && <span className="beyIsland-meta">{meta}</span>}
                                {stepShown && <span className="beyIsland-meta">{stepShown}</span>}
                            </div>
                        )}
                        <div className="beyIsland-main">
                            {/* With a card, the glyph and label are the button that opens it; its hit area covers the head. */}
                            <Trigger
                                {...(card
                                    ? {
                                          ...longPress,
                                          ref: trigger,
                                          id: triggerId,
                                          type: "button",
                                          "aria-expanded": expanded,
                                          "aria-controls": expanded ? cardId : undefined,
                                          onClick: () => {
                                              // The lift after a swipe is not a press.
                                              if (swiped.current) swiped.current = false;
                                              else if (expanded) setExpanded(false);
                                              else openCard();
                                          },
                                      }
                                    : {})}
                                className="beyIsland-trigger"
                            >
                                {icon !== null && (
                                    <span className="beyIsland-slot" aria-hidden="true">
                                        {icon === undefined || status === "success" || status === "error" ? (
                                            <PixelGlyph preset={glyph} cells={4} size="1.1em" label="" className="beyIsland-glyph" />
                                        ) : (
                                            icon
                                        )}
                                    </span>
                                )}
                                {(outcome || asking) && <span className="sr-only">{outcome || attentionLabel}: </span>}
                                <Swap text={label} className="beyIsland-label" />
                                {elapsed != null && <span className="beyIsland-elapsed">{formatElapsed(elapsed)}</span>}
                            </Trigger>
                            {action && (
                                <button type="button" className="beyIsland-action" onClick={action.onClick}>
                                    {action.label}
                                </button>
                            )}
                            {onDismiss && (
                                <button type="button" className="beyIsland-dismiss" aria-label={dismissLabel} onClick={onDismiss}>
                                    <CloseGlyph />
                                </button>
                            )}
                        </div>
                        {(progress != null || leftText) && (
                            <div className="beyIsland-bar">
                                {progress != null && <Progress value={done} label={label} />}
                                {leftText && <span className="beyIsland-eta">{leftText}</span>}
                            </div>
                        )}
                    </div>
                    <AnimatePresence initial={false} mode="popLayout">
                        {expanded && (
                            <motion.div
                                key="card"
                                ref={cardEl}
                                id={cardId}
                                className="beyIsland-card"
                                role="group"
                                aria-labelledby={triggerId}
                                tabIndex={-1}
                                initial={{ opacity: 0 }}
                                animate={{ opacity: 1 }}
                                exit={{ opacity: 0, transition: springs.exit }}
                                transition={springs.popover}
                            >
                                {card}
                            </motion.div>
                        )}
                    </AnimatePresence>
                </div>
            </motion.div>
            {aside != null && (
                <div ref={asideRef} className="beyIsland-aside">
                    {aside}
                </div>
            )}
        </div>
    );
}
