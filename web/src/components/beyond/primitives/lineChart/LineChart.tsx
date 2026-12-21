import { useId, useRef, useState, type ComponentProps, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";

import { useInView } from "../../animate/motion";
import { useMorph } from "../../animate/useMorph";
import { useSprings } from "../../animate/springs";
import { announce } from "../../state/announce";
import { cx, mergeRef } from "../../utils";
import ChartTable from "../../charts/ChartTable";
import { describeSeries, pathOf } from "./series";
import "./lineChart.css";

export { pathOf };

export type LineChartProps = {
    /** Values from left to right, evenly spaced. */
    data: number[];
    /** The bottom of the scale. Defaults to the lowest value, or 0 if that is lower. */
    min?: number;
    /** The top of the scale. Defaults to the highest value. */
    max?: number;
    /** Values that get a quiet dashed line across, such as a target or zero. */
    guides?: number[];
    /** What the chart shows, in a sentence. Its accessible name. */
    label: string;
    /** `"smooth"` bends through the points without overshooting any of them. */
    curve?: "linear" | "smooth";
    /** Fills the space under the line with a fade of its colour. */
    area?: boolean;
    /** A dot on the last value. */
    marker?: boolean;
    /** Draws the line in from the left the first time it scrolls into view. */
    drawIn?: boolean;
    /** New data moves the line there on a spring instead of jumping. */
    animate?: boolean;
    /** Pointer and arrow keys read the value at each point. Off, it is a plain image. */
    interactive?: boolean;
    /** How a value reads, on screen and to screen readers. */
    formatValue?: (value: number) => string;
    /** What each point is called, such as its date. */
    pointLabel?: (index: number, count: number) => string;
    /** The description screen readers hear. Defaults to the range and the extremes. */
    summary?: string;
    /** Added to the description when it is interactive. */
    keyHint?: string;
    /** Shows the values as a table in the chart's box instead of the line. */
    showTable?: boolean;
    /** The table's header over the point names. */
    nameHeader?: string;
    /** The table's header over the values. */
    valueHeader?: string;
} & Omit<ComponentProps<"div">, "children" | "role">;

// One unit square, stretched to the box. The strokes keep their width because they
// do not scale with it, and the dots live outside the svg so they stay round.
const SIZE = 100;

const defaultFormat = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: 2 });
const defaultPointLabel = (index: number, count: number) => `${index + 1} of ${count}`;

/** A single series as a line, scaled to fill its box. */
export default function LineChart({
    data, min, max, guides = [], label,
    curve = "linear", area = false, marker = false, drawIn = true, animate = true, interactive = true,
    formatValue = defaultFormat, pointLabel = defaultPointLabel, summary, keyHint = "Arrow keys read each value.",
    showTable = false, nameHeader = "Point", valueHeader = "Value",
    className, ref, onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onPointerLeave, onKeyDown, onBlur, ...rest
}: LineChartProps) {
    const own = useRef<HTMLDivElement>(null);
    const id = useId().replace(/\W/g, "");
    const springs = useSprings();
    const inView = useInView(own, { once: true, amount: 0.3 });
    const [active, setActive] = useState<number | null>(null);

    const n = data.length;
    const low = min ?? Math.min(0, ...data);
    const high = max ?? Math.max(low, ...data);
    const y = (value: number) => (high === low ? SIZE / 2 : SIZE - ((value - low) / (high - low)) * SIZE);
    const x = (i: number) => (n === 1 ? SIZE / 2 : (i / (n - 1)) * SIZE);

    // Guides spring with the line but in their own slots, so a new point never starts from a guide.
    const morph = animate && !springs.reduceMotion;
    const ys = useMorph(data.map(y), springs.chart, morph);
    const gs = useMorph(guides.map(y), springs.chart, morph);
    const points = data.map((_, i): [number, number] => [x(i), ys[i]]);
    const line = pathOf(points, curve);
    const at = (i: number) => ({ "--bey-x": x(i), "--bey-y": ys[i] }) as CSSProperties;

    const indexAt = (e: PointerEvent<HTMLDivElement>) => {
        const box = e.currentTarget.getBoundingClientRect();
        const t = box.width ? (e.clientX - box.left) / box.width : 0;
        return Math.min(n - 1, Math.max(0, Math.round(t * (n - 1))));
    };
    // The table is always there for screen readers, so the chart is a group they can enter,
    // or a plain div whose plot is the image: an image's children are never read.
    const group = interactive && !showTable;
    const scrub = group && n > 0;
    const shownIndex = scrub && active !== null && active < n ? active : null;
    const release = (e: PointerEvent<HTMLDivElement>) => {
        if (e.pointerType !== "mouse") setActive(null);
    };

    const keyMove = (key: string, from: number | null) => {
        const page = Math.max(1, Math.round(n / 10));
        // Keys that step back start from the end, like a slider's decrease keys.
        const here = from ?? (key === "ArrowLeft" || key === "ArrowDown" || key === "PageDown" ? n : -1);
        const moves: Record<string, number> = {
            ArrowRight: here + 1, ArrowUp: here + 1, ArrowLeft: here - 1, ArrowDown: here - 1,
            PageUp: here + page, PageDown: here - page, Home: 0, End: n - 1,
        };
        return key in moves ? Math.min(n - 1, Math.max(0, moves[key])) : null;
    };

    return (
        <div
            ref={mergeRef(own, ref)}
            role={group ? "group" : undefined}
            aria-label={group ? label : undefined}
            aria-describedby={group ? `${id}-summary` : undefined}
            tabIndex={scrub ? 0 : undefined}
            className={cx("beyLineChart", scrub && "beyLineChart--interactive", className)}
            data-state={drawIn ? (inView ? "shown" : "hidden") : undefined}
            onPointerDown={(e) => {
                onPointerDown?.(e);
                if (!scrub || e.defaultPrevented) return;
                if (e.pointerType !== "mouse") e.currentTarget.setPointerCapture?.(e.pointerId);
                setActive(indexAt(e));
            }}
            onPointerMove={(e) => {
                onPointerMove?.(e);
                if (scrub && (e.pointerType === "mouse" || e.currentTarget.hasPointerCapture?.(e.pointerId))) setActive(indexAt(e));
            }}
            onPointerUp={(e) => { onPointerUp?.(e); release(e); }}
            onPointerCancel={(e) => { onPointerCancel?.(e); setActive(null); }}
            onPointerLeave={(e) => { onPointerLeave?.(e); if (e.pointerType === "mouse") setActive(null); }}
            onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => {
                onKeyDown?.(e);
                const next = scrub && !e.defaultPrevented ? keyMove(e.key, shownIndex) : null;
                if (next === null) return;
                e.preventDefault();
                setActive(next);
                announce(`${pointLabel(next, n)}: ${formatValue(data[next])}`);
            }}
            onBlur={(e) => { onBlur?.(e); setActive(null); }}
            {...rest}
        >
            {!showTable && (
                <svg
                    className="beyLineChart__plot"
                    viewBox={`0 0 ${SIZE} ${SIZE}`}
                    preserveAspectRatio="none"
                    focusable="false"
                    {...(group ? { "aria-hidden": true } : { role: "img", "aria-label": label, "aria-describedby": `${id}-summary` })}
                >
                    {area && n > 1 && (
                        <>
                            <defs>
                                <linearGradient id={`${id}-fill`} x1={0} y1={0} x2={0} y2={1}>
                                    <stop offset={0} className="beyLineChart__fadeTop" />
                                    <stop offset={1} className="beyLineChart__fadeBottom" />
                                </linearGradient>
                            </defs>
                            <path className="beyLineChart__area" d={`${line} L${x(n - 1)},${SIZE} L0,${SIZE} Z`} fill={`url(#${id}-fill)`} />
                        </>
                    )}
                    {guides.map((value, i) => (
                        <line key={value} className="beyLineChart__guide" x1={0} x2={SIZE} y1={gs[i]} y2={gs[i]} vectorEffect="non-scaling-stroke" />
                    ))}
                    {n > 1 && <path className="beyLineChart__line" d={line} vectorEffect="non-scaling-stroke" />}
                </svg>
            )}

            {!showTable && (n === 1 || (marker && n > 1)) && <span className="beyLineChart__dot beyLineChart__dot--end" style={at(n - 1)} aria-hidden="true" />}
            {shownIndex !== null && (
                <>
                    <span className="beyLineChart__cursor" style={at(shownIndex)} aria-hidden="true" />
                    <span className="beyLineChart__dot" style={at(shownIndex)} aria-hidden="true" />
                    <span className="beyLineChart__readout" style={at(shownIndex)} aria-hidden="true">
                        <span className="beyLineChart__value">{formatValue(data[shownIndex])}</span>
                        <span className="beyLineChart__point">{pointLabel(shownIndex, n)}</span>
                    </span>
                </>
            )}
            <ChartTable
                caption={label}
                rows={data.map((value, i) => [pointLabel(i, n), formatValue(value)])}
                nameHeader={nameHeader}
                valueHeader={valueHeader}
                visible={showTable}
                describedBy={showTable ? `${id}-summary` : undefined}
            />
            <span id={`${id}-summary`} hidden>
                {summary ?? describeSeries(data, formatValue)}{scrub ? ` ${keyHint}` : ""}
            </span>
        </div>
    );
}
