import { useEffect, useId, useLayoutEffect, useRef, useState, type ComponentProps, type CSSProperties, type FocusEvent, type KeyboardEvent, type PointerEvent } from "react";

import { useInView } from "../../animate/motion";
import { cx, mergeRef } from "../../utils";
import "./heatmap.css";

/** One cell, as `cellLabel`, `onSelect` and the readout see it. */
export type HeatmapCell = {
    row: number;
    column: number;
    /** `null` when the cell has no value. */
    value: number | null;
    /** 0 is empty, up to `levels - 1`. */
    level: number;
    /** Calendar only, as `YYYY-MM-DD`. */
    date?: string;
};

type Day = { date: string | Date; value: number };

type Common = {
    /** What the grid shows, in a sentence. Its accessible name. */
    label: string;
    /** How many shades, counting the empty one. */
    levels?: number;
    /** The value that reads as empty. Defaults to the lowest value, or 0 if that is lower. */
    min?: number;
    /** The value that gets the strongest shade. Defaults to the highest value. */
    max?: number;
    /** How a value reads, on screen and to screen readers. */
    formatValue?: (value: number) => string;
    /** What each cell is called. Defaults to its date, or its row and column labels. */
    cellLabel?: (cell: HeatmapCell) => string;
    /** Shown for a cell without a value. */
    noValue?: string;
    /** Click, Enter or Space on a cell. */
    onSelect?: (cell: HeatmapCell) => void;
    /** The "Less ... More" key under the grid. */
    legend?: boolean;
    /** What each legend shade reads as to screen readers, given the highest value it holds. */
    legendLabel?: (level: number, upTo: number) => string;
    less?: string;
    more?: string;
    /** Fades the cells in, staggered, the first time the grid scrolls into view. */
    fadeIn?: boolean;
    /** Month and weekday names, and the default cell labels. Defaults to the browser's. */
    locale?: string;
    /** The description screen readers hear. Defaults to the count and the highest value. */
    summary?: string;
    /** Added to the description. */
    keyHint?: string;
};

type Matrix = {
    /** Rows of values, top to bottom. `null` is an empty cell. */
    data: (number | null)[][];
    /** Row labels, beside the grid. */
    rows?: string[];
    /** Column labels, above the grid. */
    columns?: string[];
    values?: never;
    start?: never;
    end?: never;
    weekStart?: never;
};

type Calendar = {
    /** Daily values, keyed by `YYYY-MM-DD` or as a list. A missing day has no value. */
    values: Record<string, number> | Day[];
    /** The first day shown. Defaults to 52 weeks before `end`. */
    start?: string | Date;
    /** The last day shown. Defaults to today. */
    end?: string | Date;
    /** The weekday at the top, 0 for Sunday to 6 for Saturday. */
    weekStart?: number;
    data?: never;
    rows?: never;
    columns?: never;
};

export type HeatmapProps = Common & (Matrix | Calendar) & Omit<ComponentProps<"div">, "children" | "role" | "onSelect">;

const DAY_MS = 86_400_000;

/** Days since 1970-01-01, read as a calendar date so time zones never shift it. */
export function dayOf(date: string | Date) {
    if (typeof date !== "string") return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS;
    const [y, m, d] = date.slice(0, 10).split("-").map(Number);
    return Date.UTC(y, m - 1, d) / DAY_MS;
}
const isoOf = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);
const weekdayOf = (day: number) => (((day + 4) % 7) + 7) % 7;

/** The same day of the month `by` months away, clamped to that month's length. */
function addMonths(day: number, by: number) {
    const d = new Date(day * DAY_MS);
    const y = d.getUTCFullYear(), m = d.getUTCMonth() + by;
    const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return Date.UTC(y, m, Math.min(d.getUTCDate(), last)) / DAY_MS;
}

/** Where each day of a calendar lands: weekdays as rows, weeks as columns. */
export function calendarLayout(start: number, end: number, weekStart = 0) {
    const first = start - ((weekdayOf(start) - weekStart + 7) % 7);
    const at = (day: number) => ({ row: (day - first) % 7, column: Math.floor((day - first) / 7) });
    return { first, columns: at(end).column + 1, at, dayAt: (row: number, column: number) => first + column * 7 + row };
}

type Slot = { value: number | null; date?: string } | null;

const defaultFormat = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: 2 });
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** A grid of cells shaded by value: any matrix, or daily values laid out as a calendar. */
export default function Heatmap(props: HeatmapProps) {
    const {
        label, levels: levelCount = 5, min, max, formatValue = defaultFormat, cellLabel, noValue = "No value", onSelect,
        legend = true, legendLabel, less = "Less", more = "More", fadeIn = true, locale, summary, keyHint = "Arrow keys move between cells.",
        data, rows: rowNames, columns: columnNames, values, start, end, weekStart = 0,
        className, style, ref, ...rest
    } = props;
    const own = useRef<HTMLDivElement>(null);
    const scroller = useRef<HTMLDivElement>(null);
    const readout = useRef<HTMLSpanElement>(null);
    const id = useId().replace(/\W/g, "");
    const inView = useInView(own, { once: true, amount: 0.2 });
    const [active, setActive] = useState<[number, number] | null>(null);
    const [hover, setHover] = useState<string | null>(null);
    const [focused, setFocused] = useState<string | null>(null);
    // The cell read last, kept so the readout can fade out showing it.
    const [last, setLast] = useState<string | null>(null);
    const placed = useRef(false);

    const calendar = values !== undefined;
    const levels = Math.max(2, Math.round(levelCount));

    // The grid as rows of slots, `null` where a calendar has no day.
    let slots: Slot[][];
    let rowLabels: string[];
    let headers: (string | undefined)[] = [];
    let months: { column: number; span: number; text: string }[] = [];
    let range = { from: 0, to: 0 };
    let layout: ReturnType<typeof calendarLayout> | null = null;

    if (calendar) {
        const byDay = new Map<number, number>();
        const list = Array.isArray(values) ? values.map((d) => [d.date, d.value] as const) : Object.entries(values);
        for (const [date, value] of list) {
            const day = dayOf(date);
            if (Number.isFinite(day) && finite(value)) byDay.set(day, value);
        }
        const lastDay = end !== undefined && Number.isFinite(dayOf(end)) ? dayOf(end) : dayOf(new Date());
        const firstDay = start !== undefined && Number.isFinite(dayOf(start)) ? dayOf(start) : lastDay - 364;
        range = { from: Math.min(firstDay, lastDay), to: Math.max(firstDay, lastDay) };
        const grid = calendarLayout(range.from, range.to, ((Math.round(weekStart) % 7) + 7) % 7);
        layout = grid;
        slots = Array.from({ length: 7 }, (_, row) => Array.from({ length: grid.columns }, (_, column) => {
            const day = grid.dayAt(row, column);
            return day < range.from || day > range.to ? null : { value: byDay.get(day) ?? null, date: isoOf(day) };
        }));
        const weekday = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" });
        rowLabels = slots.map((_, row) => weekday.format(grid.dayAt(row, 0) * DAY_MS));
        const month = new Intl.DateTimeFormat(locale, { month: "short", timeZone: "UTC" });
        // A month's label sits over the first week that starts inside it.
        const starts: number[] = [];
        for (let column = 0; column < grid.columns; column++) {
            const top = Math.max(grid.dayAt(0, column), range.from);
            const day = new Date(top * DAY_MS).getUTCDate();
            if (column === 0 || day <= 7) starts.push(column);
        }
        months = starts.map((column, i) => ({
            column,
            span: (starts[i + 1] ?? grid.columns) - column,
            text: month.format(Math.max(grid.dayAt(0, column), range.from) * DAY_MS),
        })).filter((m) => m.span >= 2);
    } else {
        const matrix = data ?? [];
        const width = Math.max(columnNames?.length ?? 0, ...matrix.map((r) => r.length));
        slots = matrix.map((r) => Array.from({ length: width }, (_, c) => ({ value: finite(r[c]) ? r[c] : null })));
        rowLabels = slots.map((_, r) => rowNames?.[r] ?? String(r + 1));
        headers = Array.from({ length: width }, (_, c) => columnNames?.[c] ?? String(c + 1));
    }

    const rowCount = slots.length;
    const columnCount = slots[0]?.length ?? 0;
    const all = slots.flat().flatMap((s) => (s && s.value !== null ? [s.value] : []));
    const low = min ?? Math.min(0, ...all);
    const high = max ?? Math.max(low, ...all);
    const levelOf = (v: number | null) => {
        if (v === null || v <= low) return 0;
        if (high <= low) return levels - 1;
        return Math.min(levels - 1, Math.max(1, Math.ceil(((v - low) / (high - low)) * (levels - 1))));
    };
    // 0 to 1 across the shaded levels, which the stylesheet lifts off a floor.
    const shade = (level: number) => ({ "--bey-heatmap-t": levels > 2 ? (level - 1) / (levels - 2) : 1 }) as CSSProperties;

    const dateFormat = new Intl.DateTimeFormat(locale, { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
    const cellAt = (row: number, column: number): HeatmapCell | null => {
        const slot = slots[row]?.[column];
        if (!slot) return null;
        return { row, column, value: slot.value, level: levelOf(slot.value), ...(slot.date ? { date: slot.date } : {}) };
    };
    const nameOf = (cell: HeatmapCell) =>
        cellLabel?.(cell) ?? (cell.date ? dateFormat.format(dayOf(cell.date) * DAY_MS) : `${rowLabels[cell.row]}, ${headers[cell.column]}`);
    const valueOf = (cell: HeatmapCell) => (cell.value === null ? noValue : formatValue(cell.value));

    // The one tab stop: the latest day of a calendar, the first cell of a matrix.
    const fallback = (): [number, number] | null => {
        if (layout) {
            const at = layout.at(range.to);
            return [at.row, at.column];
        }
        return rowCount && columnCount ? [0, 0] : null;
    };
    const current = active && cellAt(active[0], active[1]) ? active : fallback();

    const move = (key: string, ctrl: boolean, [row, column]: [number, number]): [number, number] | null => {
        if (layout) {
            const day = layout.dayAt(row, column);
            // The first and last week may not hold this weekday.
            const edge = (d: number, step: number) => (d < range.from || d > range.to ? d + step : d);
            const moves: Record<string, number> = {
                ArrowDown: day + 1, ArrowUp: day - 1, ArrowRight: day + 7, ArrowLeft: day - 7,
                Home: ctrl ? range.from : edge(layout.dayAt(row, 0), 7),
                End: ctrl ? range.to : edge(layout.dayAt(row, layout.columns - 1), -7),
                PageDown: Math.min(range.to, addMonths(day, 1)), PageUp: Math.max(range.from, addMonths(day, -1)),
            };
            const next = moves[key];
            if (next === undefined || next < range.from || next > range.to) return null;
            const at = layout.at(next);
            return [at.row, at.column];
        }
        const clamp = (v: number, n: number) => Math.min(n - 1, Math.max(0, v));
        const moves: Record<string, [number, number]> = {
            ArrowDown: [row + 1, column], ArrowUp: [row - 1, column], ArrowRight: [row, column + 1], ArrowLeft: [row, column - 1],
            Home: ctrl ? [0, 0] : [row, 0], End: ctrl ? [rowCount - 1, columnCount - 1] : [row, columnCount - 1],
            PageDown: [rowCount - 1, column], PageUp: [0, column],
        };
        const next = moves[key];
        return next ? [clamp(next[0], rowCount), clamp(next[1], columnCount)] : null;
    };

    const keyOf = (row: number, column: number) => `${row}-${column}`;
    const cellFrom = (target: EventTarget | null) => {
        const el = (target as HTMLElement | null)?.closest?.<HTMLElement>("[data-cell]");
        const [row, column] = (el?.dataset.cell ?? "").split("-").map(Number);
        return el ? { el, row, column } : null;
    };
    const shown = hover ?? focused;
    const readKey = shown ?? last;
    const readCell = readKey ? cellAt(...(readKey.split("-").map(Number) as [number, number])) : null;
    const open = Boolean(shown && readCell);

    // The readout follows the cell it reads, in the root's own pixels. It glides
    // between cells only while open, lands on its first cell without moving, and
    // moves with a scroll at once so it never trails the grid.
    const place = (jump = false) => {
        const root = own.current, box = readout.current;
        const el = open ? root?.querySelector(`[data-cell="${shown}"]`) : null;
        if (!root || !box || !el) {
            placed.current = false;
            return;
        }
        const first = !placed.current || jump;
        if (first) box.style.transitionProperty = "opacity";
        const outer = root.getBoundingClientRect(), r = el.getBoundingClientRect();
        // Kept inside the root, and below the cell when above would leave the screen.
        const x = Math.min(outer.width, Math.max(0, r.left + r.width / 2 - outer.left));
        const below = r.top - box.offsetHeight < 0;
        box.dataset.side = below ? "below" : "above";
        box.style.setProperty("--bey-x", String(x));
        box.style.setProperty("--bey-y", String((below ? r.bottom : r.top) - outer.top));
        box.style.setProperty("--bey-f", String(outer.width ? x / outer.width : 0.5));
        if (first) {
            void box.offsetWidth;
            box.style.transitionProperty = "";
            placed.current = true;
        }
    };
    useLayoutEffect(() => place());

    // A tap outside closes a readout a tap opened.
    useEffect(() => {
        if (!focused) return;
        const away = (e: Event) => {
            if (!own.current?.contains(e.target as Node)) setFocused(null);
        };
        document.addEventListener("pointerdown", away);
        return () => document.removeEventListener("pointerdown", away);
    }, [focused]);

    // A calendar opens on its latest weeks.
    useLayoutEffect(() => {
        const box = scroller.current;
        if (calendar && box) box.scrollLeft = box.scrollWidth;
    }, [calendar, columnCount]);

    const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
        const hit = cellFrom(e.target);
        if (!hit || e.defaultPrevented) return;
        if ((e.key === "Enter" || e.key === " ") && onSelect) {
            e.preventDefault();
            const cell = cellAt(hit.row, hit.column);
            if (cell) onSelect(cell);
            return;
        }
        const next = move(e.key, e.ctrlKey || e.metaKey, [hit.row, hit.column]);
        if (!next) return;
        e.preventDefault();
        setActive(next);
        setHover(null);
        own.current?.querySelector<HTMLElement>(`[data-cell="${keyOf(...next)}"]`)?.focus();
    };

    const onFocus = (e: FocusEvent<HTMLDivElement>) => {
        const hit = cellFrom(e.target);
        if (!hit) return;
        setActive([hit.row, hit.column]);
        setFocused(keyOf(hit.row, hit.column));
        setLast(keyOf(hit.row, hit.column));
    };

    // The gaps between cells keep the last cell, so the readout never blinks on its way across.
    const onPointerOver = (e: PointerEvent<HTMLDivElement>) => {
        const hit = cellFrom(e.target);
        if (!hit || e.pointerType !== "mouse") return;
        setHover(keyOf(hit.row, hit.column));
        setLast(keyOf(hit.row, hit.column));
    };

    // Touch and pen focus the cell on contact, so the readout shows on the tap itself.
    const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
        const hit = cellFrom(e.target);
        if (hit && e.pointerType !== "mouse") hit.el.focus({ preventScroll: true });
    };

    const cellNodes = (row: number) => slots[row].map((slot, column) => {
        const cell = cellAt(row, column);
        if (!cell || !slot) return <div key={column} role="gridcell" className="beyHeatmap__cell beyHeatmap__cell--out" />;
        const key = keyOf(row, column);
        const order = calendar ? columnCount - 1 - column : column;
        return (
            <div
                key={column}
                role="gridcell"
                data-cell={key}
                data-level={cell.level}
                data-shown={shown === key ? "" : undefined}
                tabIndex={current?.[0] === row && current?.[1] === column ? 0 : -1}
                className="beyHeatmap__cell"
                style={{ ...shade(cell.level), "--bey-heatmap-d": columnCount > 1 ? order / (columnCount - 1) : 0 } as CSSProperties}
                onClick={onSelect ? () => onSelect(cell) : undefined}
            >
                <span className="sr-only">{`${nameOf(cell)}: ${valueOf(cell)}`}</span>
            </div>
        );
    });

    let best: HeatmapCell | null = null;
    for (let row = 0; row < rowCount; row++) {
        for (let column = 0; column < columnCount; column++) {
            const cell = cellAt(row, column);
            if (cell?.value != null && (best?.value == null || cell.value > best.value)) best = cell;
        }
    }
    const described = summary ?? (calendar
        ? `${range.to - range.from + 1} days, ${all.length} with a value.`
        : `${rowCount} rows by ${columnCount} columns, ${all.length} with a value.`)
        + (best ? ` Highest ${valueOf(best)}, ${nameOf(best)}.` : "");

    return (
        <div
            ref={mergeRef(own, ref)}
            className={cx("beyHeatmap", calendar ? "beyHeatmap--calendar" : "beyHeatmap--matrix", onSelect && "beyHeatmap--selectable", className)}
            style={{ ...style, "--bey-heatmap-columns": columnCount } as CSSProperties}
            data-state={fadeIn ? (inView ? "shown" : "hidden") : undefined}
            {...rest}
        >
            <div className="beyHeatmap__body">
                {/* Row labels sit beside the scroll box, so no cell ever passes under them. Axis labels keep the cell rhythm, so text spacing skips them. */}
                <div className="beyHeatmap__side no-text-spacing" aria-hidden="true">
                    <span className="beyHeatmap__head" />
                    {rowLabels.map((text, row) => <span key={row} className="beyHeatmap__label">{text}</span>)}
                </div>
                <div ref={scroller} className="beyHeatmap__scroll" onScroll={() => place(true)}>
                    {calendar && (
                        <div className="beyHeatmap__months no-text-spacing" aria-hidden="true">
                            {months.map((m) => (
                                <span key={m.column} className="beyHeatmap__label beyHeatmap__month" style={{ gridColumn: `${m.column + 1} / span ${m.span}` }}>
                                    {m.text}
                                </span>
                            ))}
                        </div>
                    )}
                    <div
                        role="grid"
                        aria-label={label}
                        aria-describedby={`${id}-summary`}
                        aria-readonly="true"
                        className="beyHeatmap__grid"
                        onKeyDown={onKeyDown}
                        onFocus={onFocus}
                        onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setFocused(null); }}
                        onPointerOver={onPointerOver}
                        onPointerLeave={(e) => { if (e.pointerType === "mouse") setHover(null); }}
                        onPointerDown={onPointerDown}
                    >
                        {!calendar && (
                            <div role="row" className="beyHeatmap__row">
                                {/* The corner over the row headers, so each column header sits over its cells. */}
                                <span role="gridcell" className="sr-only" />
                                {headers.map((text, c) => <span key={c} role="columnheader" className="beyHeatmap__label beyHeatmap__column no-text-spacing">{text}</span>)}
                            </div>
                        )}
                        {slots.map((_, row) => (
                            <div key={row} role="row" className="beyHeatmap__row">
                                <span role="rowheader" className="sr-only">{rowLabels[row]}</span>
                                {cellNodes(row)}
                            </div>
                        ))}
                    </div>
                </div>
            </div>

            {legend && (
                <div className="beyHeatmap__legend">
                    <span className="beyHeatmap__label">{less}</span>
                    {Array.from({ length: levels }, (_, level) => {
                        const upTo = level ? low + (level / (levels - 1)) * (high - low) : low;
                        return (
                            <span key={level} className="beyHeatmap__swatch" data-level={level} style={shade(level)}>
                                <span className="sr-only">{legendLabel?.(level, upTo) ?? (level ? `up to ${formatValue(upTo)}` : formatValue(upTo))}</span>
                            </span>
                        );
                    })}
                    <span className="beyHeatmap__label">{more}</span>
                </div>
            )}

            <span ref={readout} className="beyHeatmap__readout" data-open={open ? "" : undefined} aria-hidden="true">
                {readCell && (
                    <>
                        <span className="beyHeatmap__value">{valueOf(readCell)}</span>
                        <span className="beyHeatmap__point">{nameOf(readCell)}</span>
                    </>
                )}
            </span>
            <span id={`${id}-summary`} hidden>{`${described} ${keyHint}`}</span>
        </div>
    );
}
