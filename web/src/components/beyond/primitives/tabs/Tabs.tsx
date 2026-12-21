import { Children, createContext, isValidElement, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type CSSProperties, type ReactNode, type Ref } from "react";

import Button, { type ButtonProps, type ButtonSize } from "../button/Button";
import ButtonGroup from "../button/ButtonGroup";
import TabsGoo from "./TabsGoo";
import { attachRowScroll } from "./rowScroll";
import { attachTrackSwipe } from "./trackSwipe";
import { animate, motionValue } from "../../animate/motion";
import { heading } from "../../animate/release";
import { useSprings } from "../../animate/springs";
import { useScrollEdges } from "../../scroll/useScrollEdges";
import { cx, FOCUSABLE, mergeRef } from "../../utils";
import "./tabs.css";

type TabsContextValue = {
    value: string;
    /** The tab selected before this one, for the direction the panel comes in from. */
    previous?: string;
    shift: number;
    select: (value: string) => void;
    id: (part: "tab" | "panel", value: string) => string;
};

const TabsContext = createContext<TabsContextValue | null>(null);
// Set inside Tabs.Track, where the panels sit side by side instead of hiding.
const TrackContext = createContext(false);

function useTabs(part: string) {
    const tabs = useContext(TabsContext);
    if (!tabs) throw new Error(`[Tabs] ${part} must sit inside <Tabs>.`);
    return tabs;
}

type Selection =
    | {
          /** The selected tab's value. */
          value: string;
          onValueChange: (value: string) => void;
          defaultValue?: never;
      }
    | {
          /** The tab selected first, when Tabs keeps the selection itself. */
          defaultValue: string;
          value?: never;
          onValueChange?: (value: string) => void;
      };

export type TabsProps = Selection & {
    /** How far, in CSS px, a panel slides in from the side of the tab it follows. 0 only fades it in. */
    panelShift?: number;
    children?: ReactNode;
    className?: string;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "onChange" | "ref" | "defaultValue">;

// Owns the selection and the ids that tie each tab to its panel. The tab row
// is a Button.Group, so roles, the single tab stop and arrow keys come from it.
function Tabs({ value: valueProp, defaultValue, onValueChange, panelShift = 12, className, children, ref, ...rest }: TabsProps) {
    const base = useId();
    const [own, setOwn] = useState(defaultValue ?? "");
    const value = valueProp ?? own;

    const [shown, setShown] = useState(value);
    const [previous, setPrevious] = useState<string>();
    if (shown !== value) {
        setShown(value);
        setPrevious(shown);
    }

    const controlled = valueProp !== undefined;
    // Stable, so a panel's entry is not replayed by an unrelated render.
    // An id cannot hold whitespace, aria-controls would read it as two ids.
    const id = useCallback((part: "tab" | "panel", v: string) => `${base}${part}-${v.replace(/\s+/g, "-")}`, [base]);
    const tabs = useMemo<TabsContextValue>(() => ({
        value,
        previous,
        shift: panelShift,
        select: (next) => {
            if (!controlled) setOwn(next);
            onValueChange?.(next);
        },
        id,
    }), [value, previous, panelShift, controlled, onValueChange, id]);

    return (
        <TabsContext.Provider value={tabs}>
            {/* A Tabs inside a track's panel hides its own panels again. */}
            <TrackContext.Provider value={false}>
                <div {...rest} ref={ref} className={cx("beyTabs", className)}>
                    {children}
                </div>
            </TrackContext.Provider>
        </TabsContext.Provider>
    );
}

export type TabsListProps = {
    /** A line under the selected tab, a sliding pill in a joined track, or a pill that stretches like liquid between tabs. */
    look?: "underline" | "pill" | "goo";
    /** The tab row's accessible name. */
    label?: string;
    orientation?: "horizontal" | "vertical";
    size?: ButtonSize;
    children?: ReactNode;
    className?: string;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "onChange" | "role" | "ref" | "defaultValue">;

// A row too long for its box scrolls, fading on each side with more to see, and keeps the selected tab in view.
function TabsList({ look = "underline", orientation = "horizontal", className, children, ref, ...rest }: TabsListProps) {
    const tabs = useTabs("Tabs.List");
    const goo = look === "goo";
    const row = orientation === "horizontal";
    const own = useRef<HTMLDivElement>(null);
    const setRef = useMemo(() => mergeRef(own, ref), [ref]);
    const edges = useScrollEdges(own);
    const springs = useSprings();
    const { reduceMotion } = springs;
    const live = useRef(springs);
    useLayoutEffect(() => { live.current = springs; });

    useEffect(() => {
        const list = own.current;
        if (!list || !row) return;
        return attachRowScroll(list, () => live.current);
    }, [row]);

    // Also when the row starts to scroll, as on mount, where the first pass finds it not scrolling yet.
    const scrolls = row && !(edges.atStart && edges.atEnd);
    const placed = useRef<string>(undefined);
    useEffect(() => {
        const was = placed.current;
        placed.current = scrolls ? tabs.value : undefined;
        const list = own.current;
        const tab = [...(list?.querySelectorAll<HTMLElement>("[data-bey-value]") ?? [])].find((el) => el.dataset.beyValue === tabs.value);
        if (!list || !tab || !scrolls) return;
        // Scrolls the row only, never the page. The scroll padding keeps the tab clear of the fade.
        const room = parseFloat(getComputedStyle(list).scrollPaddingInlineStart) || 0;
        const t = tab.getBoundingClientRect();
        const l = list.getBoundingClientRect();
        const by = t.left < l.left + room ? t.left - l.left - room : t.right > l.right - room ? t.right - l.right + room : 0;
        // Glides only to a new pick.
        if (by) list.scrollBy?.({ left: by, behavior: was !== undefined && was !== tabs.value && !reduceMotion ? "smooth" : "auto" });
    }, [tabs.value, scrolls, reduceMotion]);

    return (
        <ButtonGroup /* own look: tab rows, pill, underline and goo */
            {...rest}
            ref={setRef}
            orientation={orientation}
            type="switcher"
            semantics="tab"
            value={tabs.value}
            onValueChange={tabs.select}
            tone="ghost"
            // The goo layer draws the selection itself, one layer for the whole row.
            indicator={goo ? "none" : "pill"}
            attached={look !== "underline"}
            className={cx("beyTabs__list", `beyTabs__list--${look}`, className)}
            data-more-start={(row && !edges.atStart) || undefined}
            data-more-end={(row && !edges.atEnd) || undefined}
        >
            {goo && <TabsGoo value={tabs.value} />}
            {children}
        </ButtonGroup>
    );
}

export type TabsTabProps = { value: string } & Omit<ButtonProps, "value" | "href" | "asChild" | "pressed" | "onPressedChange" | "copy" | "menu" | "skipTo">;

function TabsTab({ value, ...rest }: TabsTabProps) {
    const tabs = useTabs("Tabs.Tab");
    return <Button {...rest} value={value} id={tabs.id("tab", value)} aria-controls={tabs.id("panel", value)} />;
}

export type TabsPanelProps = {
    /** The tab this panel belongs to. */
    value: string;
    children?: ReactNode;
    className?: string;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "role" | "ref" | "hidden">;

const holdsFocusable = (el: HTMLElement) =>
    [...el.querySelectorAll(FOCUSABLE)].some((node) => !(node instanceof HTMLInputElement && node.type === "hidden"));

// Hidden rather than unmounted, so a panel keeps its state and the tab's
// aria-controls always points at something.
function TabsPanel({ value, className, ref, ...rest }: TabsPanelProps) {
    const tabs = useTabs("Tabs.Panel");
    const inTrack = useContext(TrackContext);
    const selected = tabs.value === value;
    const own = useRef<HTMLDivElement>(null);
    const setRef = useMemo(() => mergeRef(own, ref), [ref]);
    const springs = useSprings();

    // A tab stop only with nothing focusable inside, so its content can still be reached and read.
    const [reachable, setReachable] = useState(true);
    useLayoutEffect(() => {
        const el = own.current;
        if (!el) return;
        const check = () => setReachable(!holdsFocusable(el));
        check();
        const observer = new MutationObserver(check);
        observer.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ["tabindex", "disabled", "href", "contenteditable", "type"] });
        return () => observer.disconnect();
    }, []);

    // Comes in from the side of the new tab: from the inline end when it follows the old one.
    const { previous, shift, id } = tabs;
    useLayoutEffect(() => {
        const el = own.current;
        if (!el || inTrack || !selected || previous === undefined || previous === value) return;
        const root = el.getRootNode() as Document;
        const from = root.getElementById?.(id("tab", previous));
        const to = root.getElementById?.(id("tab", value));
        if (!from || !to) return;
        const later = from.compareDocumentPosition(to) & Node.DOCUMENT_POSITION_FOLLOWING;
        const rtl = getComputedStyle(el).direction === "rtl";
        const x = (later ? shift : -shift) * (rtl ? -1 : 1);
        // A hidden panel has no on-screen value, so each entry starts at the offset. Leaving ends it at rest.
        const run = animate(el, { x: [x, 0], opacity: [0, 1] }, springs.settle);
        return () => run.complete();
    }, [inTrack, selected, previous, value, shift, id, springs]);

    return (
        <div
            tabIndex={reachable ? 0 : undefined}
            {...rest}
            ref={setRef}
            id={tabs.id("panel", value)}
            role="tabpanel"
            aria-labelledby={tabs.id("tab", value)}
            hidden={inTrack ? undefined : !selected}
            // On a track the others stay laid out beside it, out of reach.
            inert={inTrack && !selected ? true : undefined}
            className={cx("beyTabs__panel", className)}
        />
    );
}

export type TabsTrackProps = {
    /** A sideways swipe, or a drag with the mouse, moves to the tab beside. */
    swipe?: boolean;
    /** The panels, each a direct child. */
    children?: ReactNode;
    className?: string;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "ref">;

const panelValues = (children: ReactNode) =>
    Children.toArray(children).flatMap((child) => (isValidElement<{ value?: unknown }>(child) && typeof child.props.value === "string" ? [child.props.value] : []));

const unusable = (tab: HTMLElement | null) => !tab || (tab as HTMLButtonElement).disabled || tab.getAttribute("aria-disabled") === "true";

// The panels side by side, every one mounted, so each keeps its state. The track glides to the
// selected one from wherever it is, so a pick mid flight turns it with the speed it has, and a
// swipe follows the finger and lands on the panel it was heading for.
function TabsTrack({ swipe = true, className, children, ref, ...rest }: TabsTrackProps) {
    const tabs = useTabs("Tabs.Track");
    const values = panelValues(children);
    const index = values.indexOf(tabs.value);
    const own = useRef<HTMLDivElement>(null);
    const rail = useRef<HTMLDivElement>(null);
    const setRef = useMemo(() => mergeRef(own, ref), [ref]);
    const springs = useSprings();
    // In panels. Written to the rail as a variable, so the first paint needs no script.
    const [first] = useState(() => Math.max(0, index));
    const [at] = useState(() => motionValue(first));
    // The release speed of a swipe, in panels a second, for the glide it starts.
    const fling = useRef<number | null>(null);

    useEffect(() => at.on("change", (v) => rail.current?.style.setProperty("--bey-tabs-at", String(v))), [at]);

    const glide = useCallback(
        (to: number, velocity?: number) => {
            const from = Math.round(at.get());
            animate(at, to, velocity === undefined ? springs.release : { ...springs.release, velocity });
            // Nothing travels under reduce motion, so the panel fades in instead.
            const panel = rail.current?.children[to];
            if (springs.reduceMotion && panel && from !== to) animate(panel, { opacity: [0, 1] }, springs.release);
        },
        [at, springs],
    );

    useLayoutEffect(() => {
        const velocity = fling.current ?? undefined;
        fling.current = null;
        if (index < 0 || (at.get() === index && !at.isAnimating())) return;
        glide(index, velocity);
    }, [index, at, glide]);

    const live = useRef({ values, index, select: tabs.select, id: tabs.id, glide });
    useLayoutEffect(() => {
        live.current = { values, index, select: tabs.select, id: tabs.id, glide };
    });

    useEffect(() => {
        const el = own.current;
        if (!el || !swipe) return;
        return attachTrackSwipe(el, {
            grab: () => {
                const moving = at.isAnimating();
                at.stop();
                return { at: at.get(), count: live.current.values.length, moving };
            },
            move: (v) => at.set(v),
            release: (velocity) => {
                const { values, index, select, id, glide } = live.current;
                const v = at.get();
                const root = el.getRootNode() as Document;
                const usable = (i: number) => i >= 0 && i < values.length && !unusable(root.getElementById?.(id("tab", values[i])));
                // One of the two panels in view: the one the release was heading for, else the other.
                const lo = Math.floor(v);
                const ahead = Math.min(lo + 1, Math.max(lo, Math.round(heading(v, velocity))));
                const to = [ahead, ahead === lo ? lo + 1 : lo, index].find(usable) ?? index;
                if (to === index) return glide(index, velocity);
                const hadFocus = el.contains(root.activeElement);
                fling.current = velocity;
                select(values[to]);
                // The old panel goes inert, so focus moves on to the new tab.
                if (hadFocus) root.getElementById?.(id("tab", values[to]))?.focus({ preventScroll: true });
                // A controlled parent may refuse the change: the track goes back.
                requestAnimationFrame(() => {
                    if (fling.current === null) return;
                    fling.current = null;
                    live.current.glide(live.current.index);
                });
            },
        });
    }, [swipe, at]);

    return (
        <TrackContext.Provider value>
            <div {...rest} ref={setRef} className={cx("beyTabs__track", swipe && "beyTabs__track--swipe", className)}>
                <div ref={rail} className="beyTabs__rail" style={{ "--bey-tabs-at": first } as CSSProperties}>
                    {children}
                </div>
            </div>
        </TrackContext.Provider>
    );
}

export default Object.assign(Tabs, { List: TabsList, Tab: TabsTab, Panel: TabsPanel, Track: TabsTrack });
export { TabsList, TabsTab, TabsPanel, TabsTrack };
