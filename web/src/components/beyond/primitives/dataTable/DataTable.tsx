import type { ComponentProps, CSSProperties, Key, MouseEvent, ReactNode, Ref, RefObject } from "react";
import { useLayoutEffect, useRef, useState } from "react";

import { ArrowGlyph } from "../../icon/statusGlyphs";
import { scrollParent, useVirtualWindow } from "../../scroll/useVirtualWindow";
import { announce } from "../../state/announce";
import type { Status } from "../../state/status";
import EmptyState from "../emptyState/EmptyState";
import ErrorState from "../errorState/ErrorState";
import ScrollArea from "../scrollArea/ScrollArea";
import Skeleton from "../skeleton/Skeleton";
import { cx } from "../../utils";
import "./dataTable.css";

export type SortDirection = "ascending" | "descending";
/** The column the rows are ordered by, or null for the order they came in. */
export type DataTableSort = { key: string; direction: SortDirection } | null;

export type DataTableColumn<T> = {
    key: string;
    header: ReactNode;
    /** What the cell shows. Default: `row[key]`. */
    cell?: (row: T) => ReactNode;
    /** "end" for numbers, so the digits line up. Default "start". */
    align?: "start" | "center" | "end";
    /** Any CSS width. A long text column wraps inside it. */
    width?: CSSProperties["width"];
    sortable?: boolean;
    /** Orders two rows ascending. Default: compares `row[key]`, numbers and dates by value, text by locale with numbers in order. */
    compare?: (a: T, b: T) => number;
};

export type DataTableProps<T> = {
    columns: DataTableColumn<T>[];
    rows: T[];
    /** The table's accessible name. */
    caption: ReactNode;
    /** Keeps the caption for screen readers only. */
    hideCaption?: boolean;
    /** Names the scroll region on a narrow screen. Default: the caption, when it is a string. */
    label?: string;
    /** A stable key per row. Default: `row.id`, then the row's position in `rows`. */
    rowKey?: (row: T) => Key;
    sort?: DataTableSort;
    defaultSort?: DataTableSort;
    onSortChange?: (sort: DataTableSort) => void;
    /** The rows already come in sort order, such as from a server: the header still shows and changes the sort. */
    presorted?: boolean;
    /** "loading" keeps the rows and fades them, or draws skeleton rows when there are none. "error" shows `error`. */
    status?: Status;
    /** Skeleton rows while loading with nothing to show yet. */
    loadingRows?: number;
    /** Shown in place of the rows when there are none. Default: an EmptyState. */
    empty?: ReactNode;
    /** Shown in place of the rows on status "error". Default: an ErrorState with `onRetry`. */
    error?: ReactNode;
    onRetry?: () => unknown;
    /** Past this many rows only the rows near the view are mounted, at one fixed height. Give the columns widths so they hold still while scrolling. */
    virtualAfter?: number;
    /** The element that scrolls the rows once the table is virtual. Default: the nearest scrolling ancestor, else the page. */
    scrollRef?: RefObject<HTMLElement | null>;
    /** What a sort change announces. */
    sortMessage?: (column: string, direction: SortDirection | null) => string;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "ref" | "children">;

// A virtual row's height until the first one is measured.
const ROW_ESTIMATE = 40;

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const blank = (v: unknown) => v == null || v === "" || (typeof v === "number" && Number.isNaN(v));
const valueOf = (row: unknown, key: string) => (row as Record<string, unknown>)[key];

/** Numbers and dates by value, booleans false first, everything else as text in locale order. */
export function compareValues(a: unknown, b: unknown): number {
    if (typeof a === "number" && typeof b === "number") return a - b;
    if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime();
    if (typeof a === "boolean" && typeof b === "boolean") return Number(a) - Number(b);
    return collator.compare(String(a), String(b));
}

function sortOrder<T>(rows: T[], columns: DataTableColumn<T>[], sort: DataTableSort): number[] {
    const order = rows.map((_, i) => i);
    const column = sort && columns.find((c) => c.key === sort.key);
    if (!sort || !column) return order;
    const sign = sort.direction === "ascending" ? 1 : -1;
    const by = column.compare
        ? (a: number, b: number) => sign * column.compare!(rows[a], rows[b])
        : (a: number, b: number) => {
              const x = valueOf(rows[a], column.key), y = valueOf(rows[b], column.key);
              // Blank cells go last in both directions.
              if (blank(x) || blank(y)) return Number(blank(x)) - Number(blank(y));
              return sign * compareValues(x, y);
          };
    return order.sort(by);
}

/** The rows in the order the table draws them. Stable: equal rows keep their order. */
export const sortRows = <T,>(rows: T[], columns: DataTableColumn<T>[], sort: DataTableSort): T[] =>
    sortOrder(rows, columns, sort).map((i) => rows[i]);

// Ascending, then descending, then back to the order the rows came in.
const nextSort = (current: DataTableSort, key: string): DataTableSort =>
    current?.key !== key ? { key, direction: "ascending" } : current.direction === "ascending" ? { key, direction: "descending" } : null;

const defaultMessage = (column: string, direction: SortDirection | null) =>
    direction ? `Sorted by ${column}, ${direction}` : "Original order";

/** A semantic table with sortable columns, loading, empty and error rows, and a scroll region on narrow screens. */
export default function DataTable<T>({
    columns,
    rows,
    caption,
    hideCaption,
    label,
    rowKey,
    sort: controlled,
    defaultSort = null,
    onSortChange,
    presorted,
    status = "idle",
    loadingRows = 5,
    empty,
    error,
    onRetry,
    virtualAfter = 100,
    scrollRef,
    sortMessage = defaultMessage,
    className,
    ref,
    ...rest
}: DataTableProps<T>) {
    const [internal, setInternal] = useState<DataTableSort>(defaultSort);
    const sort = controlled === undefined ? internal : controlled;
    const loading = status === "loading";

    const order = presorted ? rows.map((_, i) => i) : sortOrder(rows, columns, sort);
    const keyOf = (i: number): Key => rowKey?.(rows[i]) ?? (valueOf(rows[i], "id") as Key | undefined) ?? i;

    // Virtual: rows of one height, the rest of the table stands in as spacer rows.
    const virtual = status !== "error" && rows.length > virtualAfter;
    const table = useRef<HTMLTableElement>(null);
    const bodyRef = useRef<HTMLTableSectionElement>(null);
    const found = useRef<HTMLElement | null>(null);
    const none = useRef<HTMLElement | null>(null);
    const [rowSize, setRowSize] = useState(ROW_ESTIMATE);
    const [focusKey, setFocusKey] = useState<Key | null>(null);
    useLayoutEffect(() => {
        if (virtual && !scrollRef && !found.current) found.current = scrollParent(table.current);
    }, [virtual, scrollRef]);
    const { start, end } = useVirtualWindow({
        count: virtual ? order.length : 0, size: rowSize, overscan: 6,
        scrollRef: virtual ? scrollRef ?? found : none, contentRef: bodyRef,
    });
    useLayoutEffect(() => {
        if (!virtual) return;
        const h = bodyRef.current?.querySelector<HTMLElement>("tr:not(.beyDataTable__spacer)")?.getBoundingClientRect().height;
        if (h && Math.abs(h - rowSize) >= 0.5) setRowSize(h);
    }, [virtual, rowSize, start, end]);

    const change = (key: string) => (event: MouseEvent<HTMLButtonElement>) => {
        const next = nextSort(sort, key);
        if (controlled === undefined) setInternal(next);
        onSortChange?.(next);
        const name = event.currentTarget.querySelector(".beyDataTable__label")?.textContent || key;
        announce(sortMessage(name, next?.direction ?? null));
    };

    const alignOf = (c: DataTableColumn<T>) => c.align && c.align !== "start" && `beyDataTable--${c.align}`;
    const fullRow = (content: ReactNode) => (
        <tr className="beyDataTable__message">
            <td colSpan={columns.length}>{content}</td>
        </tr>
    );

    let body: ReactNode;
    if (status === "error") body = fullRow(error ?? <ErrorState onRetry={onRetry} />);
    else if (loading && !rows.length)
        body = Array.from({ length: loadingRows }, (_, r) => (
            <tr key={r}>
                {columns.map((c) => (
                    <td key={c.key} className={cx(alignOf(c))}>
                        <Skeleton shape="text" className="beyDataTable__skeleton" />
                    </td>
                ))}
            </tr>
        ));
    else if (!rows.length) body = fullRow(empty ?? <EmptyState />);
    else {
        const row = (pos: number) => {
            const i = order[pos];
            return (
                <tr
                    key={keyOf(i)}
                    aria-rowindex={virtual ? pos + 2 : undefined}
                    onFocus={virtual ? () => setFocusKey(keyOf(i)) : undefined}
                >
                    {columns.map((c) => (
                        <td key={c.key} className={cx(alignOf(c))}>
                            {c.cell ? c.cell(rows[i]) : (valueOf(rows[i], c.key) as ReactNode)}
                        </td>
                    ))}
                </tr>
            );
        };
        if (!virtual) body = order.map((_, pos) => row(pos));
        else {
            // The focused row stays mounted past the window, so scrolling away never drops focus.
            const at = focusKey === null ? -1 : order.findIndex((i) => keyOf(i) === focusKey);
            const spans: [number, number][] = [[start, end]];
            if (at >= 0 && at < start) spans.unshift([at, at + 1]);
            else if (at >= end) spans.push([at, at + 1]);
            const parts: ReactNode[] = [];
            let from = 0;
            const spacer = (to: number) => (
                // Never a row key, which can be any string the app gives.
                <tr key={`\u0000spacer${from}`} className="beyDataTable__spacer" aria-hidden="true">
                    <td colSpan={columns.length} style={{ height: (to - from) * rowSize }} />
                </tr>
            );
            for (const [a, b] of spans) {
                parts.push(spacer(a));
                for (let pos = a; pos < b; pos++) parts.push(row(pos));
                from = b;
            }
            parts.push(spacer(order.length));
            body = parts;
        }
    }

    return (
        <ScrollArea
            {...rest}
            ref={ref}
            axis="x"
            tabStop="scroll"
            label={label ?? (typeof caption === "string" ? caption : undefined)}
            className={cx("beyDataTable", "outfit", className)}
        >
            <table
                ref={table}
                className="beyDataTable__table"
                aria-busy={loading || undefined}
                aria-rowcount={virtual ? rows.length + 1 : undefined}
                data-virtual={virtual ? "" : undefined}
            >
                <caption className={cx("beyDataTable__caption", hideCaption && "sr-only")}>{caption}</caption>
                {columns.some((c) => c.width !== undefined) && (
                    <colgroup>
                        {columns.map((c) => <col key={c.key} style={c.width === undefined ? undefined : { width: c.width }} />)}
                    </colgroup>
                )}
                <thead>
                    <tr aria-rowindex={virtual ? 1 : undefined}>
                        {columns.map((c) => {
                            const direction = sort?.key === c.key ? sort.direction : undefined;
                            return (
                                <th key={c.key} scope="col" aria-sort={c.sortable ? direction : undefined} className={cx(alignOf(c))}>
                                    {c.sortable ? (
                                        <button type="button" className="beyDataTable__sort" onClick={change(c.key)}>
                                            <span className="beyDataTable__label">{c.header}</span>
                                            <span className="beyDataTable__glyph"><ArrowGlyph /></span>
                                        </button>
                                    ) : (
                                        c.header
                                    )}
                                </th>
                            );
                        })}
                    </tr>
                </thead>
                <tbody
                    ref={bodyRef}
                    data-loading={(loading && rows.length > 0) || undefined}
                    onBlur={virtual ? (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setFocusKey(null); } : undefined}
                >
                    {body}
                </tbody>
            </table>
        </ScrollArea>
    );
}
