import { useEffect, useId, useLayoutEffect, useRef, useState, type ComponentProps, type CSSProperties, type FocusEvent, type Key, type KeyboardEvent, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type Ref, type RefObject } from "react";

import { animate, ended, motion, motionValue, type MotionValue } from "../../animate/motion";
import { useSprings } from "../../animate/springs";
import { boundsOf, edgeSpeed, scrollBox, scrollBy } from "../../gesture/edgeScroll";
import { LONG_PRESS_MS, LONG_PRESS_TOLERANCE } from "../../gesture/useLongPress";
import { nextRow } from "../../keys/listKeys";
import { useVirtualRows } from "../../scroll/useVirtualRows";
import { scrollParent } from "../../scroll/useVirtualWindow";
import { announce } from "../../state/announce";
import { useOptimisticValue } from "../../state/optimistic";
import "../../state/status.css";
import { cx, mergeRef, haptic } from "../../utils";
import EmptyState from "../emptyState/EmptyState";
import { gapOf, indexAt, moveItem, offsetOf, shiftOf, type Slot } from "./sort";
import "./sortableList.css";

export type SortableItemState = {
    /** The item's place in the order, from 0. */
    index: number;
    /** In hand, by pointer or keyboard. */
    lifted: boolean;
    disabled: boolean;
};

export type SortableMove<T> = { item: T; from: number; to: number };

type Place = (label: string, place: number, total: number) => string;

export type SortableListProps<T> = {
    /** The order, controlled: update it from `onReorder`. Leave it out to let the list hold it. */
    items?: readonly T[];
    defaultItems?: readonly T[];
    /** A drop changed the order: the new order, and which item went where. Once per drop, never while moving. A promise keeps the new order on screen while it runs, a rejection glides the rows back. */
    onReorder?: (items: T[], move: SortableMove<T>) => void | Promise<unknown>;
    /** A stable key per item, never its index. */
    itemKey: (item: T) => Key;
    /** Names an item in the announcements. */
    itemLabel: (item: T) => string;
    /** What one item shows, inside its row. `children` as a function does the same. */
    renderItem?: (item: T, state: SortableItemState) => ReactNode;
    children?: (item: T, state: SortableItemState) => ReactNode;
    /** Only a `SortableList.Handle` starts a pointer drag. Rows then keep text selection and touch scrolls them. */
    handle?: boolean;
    /** Items that stay where they are. Others still move past them. */
    isDisabled?: (item: T) => boolean;
    disabled?: boolean;
    as?: "ol" | "ul";
    /** Past this many items only the rows near the viewport are mounted. Rows keep their own heights. */
    virtualAfter?: number;
    /** The element that scrolls the list once it is virtual. Default: the nearest scrolling ancestor, else the page. */
    scrollRef?: RefObject<HTMLElement | null>;
    /** The accessible name of the list. */
    label?: string;
    /** Shown while there are no items. Default: an EmptyState. null for nothing. */
    empty?: ReactNode;
    /** Read with each item as its description. */
    instructionsLabel?: string;
    liftedLabel?: Place;
    /** Announced at each step of a move. */
    movedLabel?: Place;
    droppedLabel?: Place;
    cancelledLabel?: Place;
    /** Announced when a save fails and the old order comes back. "" stays silent. */
    errorLabel?: string;
    className?: string;
    ref?: Ref<HTMLElement>;
} & Omit<ComponentProps<"ol">, "ref" | "children">;

type Row = { el: HTMLLIElement; y: MotionValue<number>; scale: MotionValue<number> };

type Drag = {
    key: Key;
    label: string;
    from: number;
    to: number;
    via: "pointer" | "keys";
    keys: Key[];
    /** Each key's place in `keys`. */
    index: Map<Key, number>;
    slots: Slot[];
    gap: number;
    /** Where each row is heading, so an unchanged target does not restart its spring. */
    targets: number[];
};

type Press = {
    id: number;
    index: number;
    x: number;
    y: number;
    mouse: boolean;
    timer: number;
    /** Set once the press lifted its row. */
    lift?: { y0: number; startY: number; top0: number; box: Element | null; frame: number };
};

// Mouse travel before a press becomes a drag, so a click stays a click.
const SLOP = 4;
// The edge band that scrolls its container, and the top speed in px per frame.
const EDGE = 56;
const EDGE_SPEED = 18;
const LIFT_SCALE = 1.02;
// A mouse press here keeps its own behaviour: a field, a control, a link or image drag.
const OWN_DRAG = "input, textarea, select, button, a[href], img, [draggable='true'], [contenteditable]:not([contenteditable='false'])";
const MOVES: Record<string, true> = { ArrowUp: true, ArrowDown: true, Home: true, End: true };
// A virtual row's height until it is measured.
const ROW_ESTIMATE = 48;

/** Six dots, the grip a drag starts from. */
function Grip() {
    return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
            <path d="M9 4.5a1.5 1.5 0 1 1 0 3a1.5 1.5 0 0 1 0-3m6 0a1.5 1.5 0 1 1 0 3a1.5 1.5 0 0 1 0-3m-6 6a1.5 1.5 0 1 1 0 3a1.5 1.5 0 0 1 0-3m6 0a1.5 1.5 0 1 1 0 3a1.5 1.5 0 0 1 0-3m-6 6a1.5 1.5 0 1 1 0 3a1.5 1.5 0 0 1 0-3m6 0a1.5 1.5 0 1 1 0 3a1.5 1.5 0 0 1 0-3" />
        </svg>
    );
}

/** The grip a row is dragged by. Pointer only: the keyboard moves the focused row itself. */
export function SortableHandle({ className, children, ...rest }: ComponentProps<"span">) {
    return (
        <span {...rest} className={cx("beySortableList__handle", className)} data-sortable-handle="" aria-hidden="true">
            {children ?? <Grip />}
        </span>
    );
}

type RowProps = { id: Key; registry: Map<Key, Row>; place?: CSSProperties; ref?: Ref<HTMLLIElement> } & Omit<ComponentProps<typeof motion.li>, "ref" | "style" | "id">;

function SortableRow({ id, registry, place, children, ref, ...li }: RowProps) {
    const [y] = useState(() => motionValue(0));
    const [scale] = useState(() => motionValue(1));
    const own = useRef<HTMLLIElement>(null);
    useLayoutEffect(() => {
        const el = own.current;
        if (!el) return;
        registry.set(id, { el, y, scale });
        return () => {
            if (registry.get(id)?.el === el) registry.delete(id);
        };
    }, [id, registry, y, scale]);
    useEffect(() => () => { y.stop(); scale.stop(); }, [y, scale]);
    return (
        <motion.li {...li} ref={mergeRef(own, ref)} style={{ y, scale, ...place }}>
            {children}
        </motion.li>
    );
}

/**
 * A list the user puts in order. A pointer drag (a long press by touch, or the handle) lifts a row
 * and carries it 1:1 while the others step aside; the drop springs it into its slot with the
 * pointer's speed. Keyboard: Space lifts the focused row, the arrows, Home and End move it, Space or
 * Enter drops it and Escape puts it back. Every step is announced.
 */
export default function SortableList<T>({
    items,
    defaultItems = [],
    onReorder,
    itemKey,
    itemLabel,
    renderItem,
    children,
    handle = false,
    isDisabled,
    disabled = false,
    as = "ol",
    virtualAfter = 100,
    scrollRef,
    label,
    empty = <EmptyState />,
    instructionsLabel = "Press Space to lift, the arrow keys to move, Space to drop, Escape to cancel.",
    liftedLabel = (name, place, total) => `Lifted ${name}, position ${place} of ${total}`,
    movedLabel = (_name, place, total) => `Moved to position ${place} of ${total}`,
    droppedLabel = (name, place, total) => `Dropped ${name} at position ${place} of ${total}`,
    cancelledLabel = (name, place, total) => `Cancelled, ${name} back at position ${place} of ${total}`,
    errorLabel = "Order not saved",
    className,
    ref,
    ...rest
}: SortableListProps<T>) {
    const springs = useSprings();
    // The newest order that saved. A drop shows at once while its save runs, a failure goes back here.
    const [own, setOwn] = useState<readonly T[]>(defaultItems);
    const opt = useOptimisticValue<readonly T[], Key>(items ?? own, errorLabel);
    const order = opt.shown;
    const failed = opt.failed?.key;
    // A save landing after the newest failed changes the order on screen.
    const rolledBack = useRef(false);
    const [registry] = useState(() => new Map<Key, Row>());
    const [lifted, setLifted] = useState<Key | null>(null);
    const [focusKey, setFocusKey] = useState<Key | null>(null);
    const [dropped, setDropped] = useState(0);
    const list = useRef<HTMLElement>(null);
    const drag = useRef<Drag | null>(null);
    const press = useRef<Press | null>(null);
    const settle = useRef<{ before: Map<Key, number>; key: Key; velocity: number; refocus: boolean } | null>(null);
    const swallow = useRef(0);
    const hint = useId();
    const render = renderItem ?? children;

    const total = order.length;
    const keyOf = (i: number) => itemKey(order[i]);
    const off = (i: number) => disabled || !!isDisabled?.(order[i]);

    // Virtual: rows sit at measured offsets, kept by key so a new order keeps them.
    const virtual = total > virtualAfter;
    const found = useRef<HTMLElement | null>(null);
    useLayoutEffect(() => {
        if (virtual && !scrollRef && !found.current) found.current = scrollParent(list.current);
    });
    // The box holds the list's row gap and padding: absolute rows sit inside the padding themselves.
    const { start: first, end: last, offsets, place, box } = useVirtualRows<Key>({
        on: virtual, keys: virtual ? order.map(itemKey) : [], list, scrollRef: scrollRef ?? found, estimate: ROW_ESTIMATE,
        entries: () => Array.from(registry, ([k, row]) => [k, row.el] as const),
    });
    const gap = box.gap;
    // Rows placed after mounting mid-drag, and a row keys moved focus to before it mounted.
    const [placed] = useState(() => new WeakSet<HTMLLIElement>());
    const focusNext = useRef(false);

    // The list's content top on screen, so a scroll anywhere keeps the lifted row under the pointer.
    const contentTop = () => {
        const el = list.current;
        return el ? el.getBoundingClientRect().top + el.clientTop - el.scrollTop : 0;
    };

    const fade = (row: Row) => void animate(row.el, { opacity: [0.4, 1] }, springs.settle);

    /** Springs a row to `to` from where it is, keeping its speed. Reduced: a jump and a short fade. Settles once it lands or something else moves it. */
    const glide = (row: Row, to: number, velocity?: number) => {
        if (springs.reduceMotion) {
            if (row.y.get() !== to) fade(row);
            row.y.jump(to);
            return Promise.resolve(true);
        }
        return ended(animate(row.y, to, velocity === undefined ? springs.release : { ...springs.release, velocity }), row.y);
    };

    const retarget = (d: Drag, at: number) => {
        const to = Math.max(0, Math.min(d.keys.length - 1, at));
        const moved = to !== d.to;
        d.to = to;
        d.keys.forEach((k, i) => {
            const t = i === d.from ? 0 : shiftOf(i, d.from, to, d.slots, d.gap);
            const row = registry.get(k);
            if (i === d.from || t === d.targets[i] || !row) return;
            d.targets[i] = t;
            void glide(row, t);
        });
        return moved;
    };

    const lift = (i: number, via: Drag["via"]) => {
        const keys = order.map(itemKey);
        // Virtual rows are mostly unmounted: their slots come from the measured layout.
        const slots = keys.map((k, n) => {
            if (offsets) return { top: box.top + offsets[n], height: offsets[n + 1] - offsets[n] - gap };
            const el = registry.get(k)?.el;
            return { top: el?.offsetTop ?? 0, height: el?.offsetHeight ?? 0 };
        });
        const row = registry.get(keys[i]);
        if (!row) return null;
        row.y.stop();
        const d: Drag = {
            key: keys[i], label: itemLabel(order[i]), from: i, to: i, via, keys, index: new Map(keys.map((k, n) => [k, n])),
            slots, gap: offsets ? gap : gapOf(slots), targets: keys.map(() => 0),
        };
        drag.current = d;
        setLifted(d.key);
        setFocusKey(d.key);
        if (document.activeElement !== row.el) row.el.focus({ preventScroll: true });
        if (!springs.reduceMotion) void animate(row.scale, LIFT_SCALE, springs.release);
        announce(liftedLabel(d.label, i + 1, total));
        return row;
    };

    // The lifted row follows the pointer 1:1 from where it was grabbed, scroll included.
    const follow = (d: Drag, p: Press) => {
        const row = registry.get(d.key);
        if (!row || !p.lift) return;
        row.y.set(p.lift.y0 + p.y - p.lift.startY - (contentTop() - p.lift.top0));
        const s = d.slots[d.from];
        if (retarget(d, indexAt(s.top + s.height / 2 + row.y.get(), d.from, d.slots))) announce(movedLabel(d.label, d.to + 1, d.keys.length));
    };

    // Keeps a row moved by keys in view.
    const reveal = (row: Row, offset: number) => {
        const box = scrollBox(list.current ?? row.el);
        const r = row.el.getBoundingClientRect();
        const top = r.top - row.y.get() + offset;
        const b = boundsOf(box);
        const by = top < b.top ? top - b.top : top + r.height > b.bottom ? top + r.height - b.bottom : 0;
        if (by) scrollBy(box, { top: by }, !springs.reduceMotion);
    };

    const step = (d: Drag, at: number) => {
        retarget(d, at);
        const row = registry.get(d.key);
        if (row) {
            const offset = offsetOf(d.from, d.to, d.slots, d.gap);
            void glide(row, offset);
            reveal(row, offset);
        }
        announce(movedLabel(d.label, d.to + 1, d.keys.length));
    };

    // Glides the rows to an order the app did not drop.
    const glideBack = () => {
        const was = new Map<Key, number>();
        for (const [k, r] of registry) was.set(k, r.el.offsetTop);
        settle.current = { before: was, key: "", velocity: 0, refocus: false };
        setDropped((n) => n + 1);
    };

    const drop = (commit: boolean, velocity = 0) => {
        const d = drag.current;
        if (!d) return;
        drag.current = null;
        setLifted(null);
        const row = registry.get(d.key);
        if (row) void animate(row.scale, 1, springs.release);
        // The order changed under the drag: put the row back rather than move the wrong one.
        const same = order.length === d.keys.length && order.every((it, i) => itemKey(it) === d.keys[i]);
        const to = commit && same ? d.to : d.from;
        const said = (commit ? droppedLabel : cancelledLabel)(d.label, to + 1, d.keys.length);
        if (to === d.from) {
            retarget(d, d.from);
            if (row) {
                row.el.setAttribute("data-settling", "");
                void glide(row, 0, velocity).then(() => row.el.removeAttribute("data-settling"));
            }
            return announce(said);
        }
        // Mounted rows from where they are, the rest from their slots.
        settle.current = { before: new Map(d.keys.map((k, i) => [k, registry.get(k)?.el.offsetTop ?? d.slots[i].top])), key: d.key, velocity, refocus: !!row && document.activeElement === row.el };
        const next = moveItem(order, d.from, to);
        const item = order[d.from];
        rolledBack.current = false;
        opt.run(
            next,
            () => onReorder?.(next, { item, from: d.from, to }),
            d.key,
            (saved) => {
                if (items !== undefined) return;
                if (rolledBack.current) glideBack();
                setOwn(saved);
            },
            () => {
                rolledBack.current = true;
                glideBack();
            },
        );
        setDropped((n) => n + 1);
        announce(said);
    };

    // Pointer session: press, then a lift once it moves (mouse, handle) or holds (touch on a row).
    const begin = (p: Press) => {
        const row = lift(p.index, "pointer");
        if (!row) return end();
        p.lift = { y0: row.y.get(), startY: p.y, top0: contentTop(), box: scrollBox(list.current ?? row.el), frame: 0 };
        try { row.el.setPointerCapture?.(p.id); } catch { /* the pointer already ended */ }
        if (!p.mouse) haptic();
        const tick = () => {
            const d = drag.current;
            if (!d || press.current !== p || !p.lift) return;
            const b = boundsOf(p.lift.box);
            const v = edgeSpeed(p.y, b.top, b.bottom, EDGE, EDGE_SPEED);
            if (v) {
                scrollBy(p.lift.box, { top: v });
                follow(d, p);
            }
            p.lift.frame = requestAnimationFrame(tick);
        };
        p.lift.frame = requestAnimationFrame(tick);
    };

    const end = () => {
        const p = press.current;
        if (!p) return;
        press.current = null;
        window.clearTimeout(p.timer);
        if (p.lift) cancelAnimationFrame(p.lift.frame);
        listen(false);
    };

    const onMove = (e: PointerEvent) => {
        const p = press.current;
        if (!p || e.pointerId !== p.id) return;
        if (p.mouse && !(e.buttons & 1)) return onUp(e);
        if (!p.lift) {
            const far = Math.hypot(e.clientX - p.x, e.clientY - p.y);
            // A touch that moves before the hold fires is a scroll.
            if (p.timer) return void (far > LONG_PRESS_TOLERANCE && end());
            if (far <= SLOP) return;
            begin(p);
        }
        if (p.mouse) {
            e.preventDefault();
            window.getSelection?.()?.removeAllRanges();
        }
        p.y = e.clientY;
        if (drag.current) follow(drag.current, p);
    };

    const onUp = (e: PointerEvent) => {
        const p = press.current;
        if (!p || e.pointerId !== p.id) return;
        const was = !!p.lift;
        end();
        if (!was) return;
        // The lift after a drag is not a press on the row.
        window.clearTimeout(swallow.current);
        swallow.current = window.setTimeout(() => (swallow.current = 0), 300);
        const d = drag.current;
        drop(true, d ? registry.get(d.key)?.y.getVelocity() ?? 0 : 0);
    };

    const onCancel = (e: PointerEvent | null) => {
        const p = press.current;
        if (!p || (e && e.pointerId !== p.id)) return;
        const was = !!p.lift;
        end();
        if (was) drop(false);
    };

    const onEscape = (e: globalThis.KeyboardEvent) => {
        if (e.key !== "Escape" || !press.current?.lift) return;
        e.preventDefault();
        e.stopPropagation();
        onCancel(null);
    };

    // Window listeners outlive renders, so they call through to the latest handlers.
    const latest = useRef({ onMove, onUp, onCancel, onEscape, end, glide });
    useLayoutEffect(() => { latest.current = { onMove, onUp, onCancel, onEscape, end, glide }; });
    const [win] = useState(() => ({
        move: (e: PointerEvent) => latest.current.onMove(e),
        up: (e: PointerEvent) => latest.current.onUp(e),
        cancel: (e: PointerEvent) => latest.current.onCancel(e),
        blur: () => latest.current.onCancel(null),
        key: (e: globalThis.KeyboardEvent) => latest.current.onEscape(e),
        select: (e: Event) => { if (press.current?.mouse) e.preventDefault(); },
    }));
    function listen(on: boolean) {
        const method = on ? "addEventListener" : "removeEventListener";
        window[method]("pointermove", win.move as EventListener);
        window[method]("pointerup", win.up as EventListener);
        window[method]("pointercancel", win.cancel as EventListener);
        window[method]("blur", win.blur);
        window[method]("keydown", win.key as EventListener, true);
        document[method]("selectstart", win.select);
    }
    useEffect(() => () => latest.current.end(), []);

    // After a drop the rows sit in their new slots. Each keeps what is on screen and springs from there to rest.
    useLayoutEffect(() => {
        const s = settle.current;
        if (!s) return;
        settle.current = null;
        for (const [key, row] of registry) {
            const was = s.before.get(key);
            if (was === undefined) continue;
            const velocity = key === s.key ? s.velocity : row.y.getVelocity();
            const from = row.y.get() - (row.el.offsetTop - was);
            row.y.jump(from);
            if (key === s.key) {
                if (s.refocus) row.el.focus({ preventScroll: true });
                row.el.setAttribute("data-settling", "");
                void latest.current.glide(row, 0, velocity).then(() => row.el.removeAttribute("data-settling"));
            } else if (from !== 0) void latest.current.glide(row, 0, velocity);
        }
    }, [dropped, registry]);

    // Rows measured mid-drag move the slots: the drag takes the new ones, the lifted row stays put on screen.
    useLayoutEffect(() => {
        const d = drag.current;
        if (!d || !offsets || order.length !== d.keys.length || order.some((it, n) => d.index.get(itemKey(it)) !== n)) return;
        const slots = d.keys.map((_, n) => ({ top: box.top + offsets[n], height: offsets[n + 1] - offsets[n] - gap }));
        if (gap === d.gap && slots.every((s, n) => s.top === d.slots[n].top && s.height === d.slots[n].height)) return;
        const by = slots[d.from].top - d.slots[d.from].top;
        d.slots = slots;
        d.gap = gap;
        const row = registry.get(d.key);
        const p = press.current;
        if (p?.lift) {
            p.lift.y0 -= by;
            follow(d, p);
        } else if (row) {
            retarget(d, d.to);
            row.y.jump(row.y.get() - by);
            void glide(row, offsetOf(d.from, d.to, d.slots, d.gap));
        }
    });

    // A row that mounts mid-drag, scrolled into view, starts already stepped aside.
    useLayoutEffect(() => {
        const d = drag.current;
        for (const [key, row] of registry) {
            if (placed.has(row.el)) continue;
            placed.add(row.el);
            const i = d && key !== d.key ? d.index.get(key) : undefined;
            if (!d || i === undefined) continue;
            d.targets[i] = shiftOf(i, d.from, d.to, d.slots, d.gap);
            row.y.jump(d.targets[i]);
        }
    });

    // Keys moved focus to a row that was not mounted yet.
    useLayoutEffect(() => {
        if (!focusNext.current || focusKey === null) return;
        focusNext.current = false;
        registry.get(focusKey)?.el.focus();
    }, [focusKey, registry]);

    // A finger holding a lifted row drags it instead of scrolling the page.
    useEffect(() => {
        const el = list.current;
        if (!el) return;
        const hold = (e: TouchEvent) => { if (press.current?.lift && e.cancelable) e.preventDefault(); };
        el.addEventListener("touchmove", hold, { passive: false });
        return () => el.removeEventListener("touchmove", hold);
    }, [as]);

    const onPress = (e: ReactPointerEvent<HTMLLIElement>, i: number) => {
        if (press.current || drag.current || !e.isPrimary || off(i)) return;
        const mouse = e.pointerType === "mouse";
        if (mouse && (e.button !== 0 || e.ctrlKey)) return;
        const li = e.currentTarget;
        const target = e.target instanceof Element ? e.target : null;
        const grip = target?.closest("[data-sortable-handle]");
        const onGrip = !!grip && li.contains(grip);
        const keeps = target?.closest(OWN_DRAG);
        if (handle ? !onGrip : !onGrip && keeps && keeps !== li && li.contains(keeps)) return;
        const p: Press = { id: e.pointerId, index: i, x: e.clientX, y: e.clientY, mouse, timer: 0 };
        if (e.pointerType === "touch" && !onGrip) {
            p.timer = window.setTimeout(() => {
                p.timer = 0;
                if (press.current === p) begin(p);
            }, LONG_PRESS_MS);
        }
        press.current = p;
        listen(true);
    };

    const onKey = (e: KeyboardEvent<HTMLLIElement>, i: number) => {
        if (e.target !== e.currentTarget) return;
        const d = drag.current;
        if (d) {
            if (d.via !== "keys") return;
            const k = e.key;
            const to = k === "ArrowUp" ? d.to - 1 : k === "ArrowDown" ? d.to + 1 : k === "Home" ? 0 : k === "End" ? d.keys.length - 1 : null;
            if (to !== null) step(d, to);
            // A held Space repeats: the press that lifted must not also drop.
            else if (k === " " || k === "Enter") {
                if (!e.repeat) drop(true);
            }
            else if (k === "Escape") {
                e.stopPropagation();
                drop(false);
            } else return;
            e.preventDefault();
            return;
        }
        if (MOVES[e.key]) {
            e.preventDefault();
            const j = nextRow(order.map((it, n) => ({ label: itemLabel(it), disabled: off(n) })), i, e.key);
            setFocusKey(keyOf(j));
            const el = registry.get(keyOf(j))?.el;
            if (el) el.focus();
            else focusNext.current = true;
        } else if (e.key === " " && !off(i)) {
            e.preventDefault();
            if (!e.repeat) lift(i, "keys");
        }
    };

    const onBlur = (e: FocusEvent<HTMLLIElement>, key: Key) => {
        const d = drag.current;
        if (e.target === e.currentTarget && d?.via === "keys" && d.key === key) drop(false);
    };

    const onClickCapture = (e: MouseEvent) => {
        if (!swallow.current) return;
        e.preventDefault();
        e.stopPropagation();
        window.clearTimeout(swallow.current);
        swallow.current = 0;
    };

    const firstOn = order.findIndex((_, i) => !off(i));
    const rover = order.some((it, i) => itemKey(it) === focusKey && !off(i)) ? focusKey : firstOn >= 0 ? keyOf(firstOn) : null;

    // Virtual: the rows near the view, plus the focused and the lifted row wherever they are.
    let shown = order.map((_, i) => i);
    if (offsets) {
        const keep = new Set<number>();
        for (let i = first; i < last; i++) keep.add(i);
        order.forEach((it, i) => {
            const k = itemKey(it);
            if (k === rover || k === lifted) keep.add(i);
        });
        shown = [...keep].sort((a, b) => a - b);
    }

    const rows = shown.map((i) => {
        const item = order[i];
        const key = itemKey(item);
        const isOff = off(i);
        const up = lifted === key;
        return (
            <SortableRow
                key={key}
                id={key}
                registry={registry}
                place={place(i)}
                aria-setsize={offsets ? total : undefined}
                aria-posinset={offsets ? i + 1 : undefined}
                className={cx("beySortableList__item", isOff && "deactive")}
                tabIndex={key === rover ? 0 : -1}
                aria-disabled={isOff || undefined}
                aria-describedby={hint}
                data-lifted={up || undefined}
                data-bey-status={failed === key ? "error" : undefined}
                onPointerDown={(e) => onPress(e, i)}
                onKeyDown={(e) => onKey(e, i)}
                onFocus={(e) => { if (e.target === e.currentTarget) setFocusKey(key); }}
                onBlur={(e) => onBlur(e, key)}
                onContextMenu={(e) => { if (press.current && !press.current.mouse) e.preventDefault(); }}
            >
                {render?.(item, { index: i, lifted: up, disabled: isOff })}
            </SortableRow>
        );
    });
    // role="list" keeps list semantics without the bullets.
    const props = {
        role: "list",
        "aria-label": label,
        ...rest,
        className: cx("beySortableList", className),
        "data-handle": handle || undefined,
        "data-dragging": lifted !== null || undefined,
        "data-virtual": offsets ? "" : undefined,
        style: offsets ? { ...rest.style, boxSizing: "border-box" as const, height: Math.max(0, offsets[total] - gap) + box.edges } : rest.style,
        onClickCapture,
    };

    return (
        <>
            {as === "ul" ? <ul {...props} ref={mergeRef(list, ref)}>{rows}</ul> : <ol {...props} ref={mergeRef(list, ref)}>{rows}</ol>}
            {total === 0 && empty !== null && <div className="beySortableList__empty">{empty}</div>}
            <span id={hint} hidden>{instructionsLabel}</span>
        </>
    );
}

SortableList.Handle = SortableHandle;
