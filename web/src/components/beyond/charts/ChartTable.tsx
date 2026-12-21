import { useId, useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from "react";

import { cx, mergeRef } from "../utils";
import "./chartTable.css";

export type ChartTableProps = {
    /** Names the table, drawn above it when visible. Usually the chart's label. */
    caption: string;
    /** One row per point: its name and its formatted values. */
    rows: [name: string, ...values: string[]][];
    nameHeader: string;
    /** One header per value column. Columns after the first read quieter. */
    valueHeader: string | string[];
    /** Drawn in the chart's box. Otherwise only screen readers reach it. */
    visible?: boolean;
    /** The id of a description, such as the chart's summary. */
    describedBy?: string;
} & Omit<ComponentProps<"div">, "children">;

/** A chart's data as a real table, hidden or drawn in place of the plot. */
export default function ChartTable({ caption, rows, nameHeader, valueHeader, visible = false, describedBy, className, ref, ...rest }: ChartTableProps) {
    const id = useId();
    const box = useRef<HTMLDivElement>(null);
    const setBox = useMemo(() => mergeRef(box, ref), [ref]);
    const [scrolls, setScrolls] = useState(false);

    useLayoutEffect(() => {
        const el = box.current;
        if (!visible || !el) return setScrolls(false);
        const sync = () => setScrolls(el.scrollHeight - el.clientHeight > 1 || el.scrollWidth - el.clientWidth > 1);
        sync();
        const observer = new ResizeObserver(sync);
        observer.observe(el);
        if (el.firstElementChild) observer.observe(el.firstElementChild);
        return () => observer.disconnect();
    }, [visible, rows.length]);

    return (
        <div
            ref={setBox}
            className={cx("beyChartTable", visible ? "beyChartTable--shown" : "sr-only", className)}
            role={visible ? "region" : undefined}
            aria-labelledby={visible ? id : undefined}
            // Only a box that scrolls is a tab stop, so keyboard users can scroll it too.
            tabIndex={scrolls ? 0 : undefined}
            {...rest}
        >
            <table className="beyChartTable__table" aria-describedby={describedBy}>
                <caption id={id} className="beyChartTable__caption">{caption}</caption>
                <thead>
                    <tr>
                        <th scope="col">{nameHeader}</th>
                        {[valueHeader].flat().map((header, i) => (
                            <th key={i} scope="col" className="beyChartTable__value">{header}</th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {rows.map(([name, ...values], i) => (
                        <tr key={i}>
                            <th scope="row">{name}</th>
                            {values.map((value, j) => <td key={j} className="beyChartTable__value">{value}</td>)}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}
