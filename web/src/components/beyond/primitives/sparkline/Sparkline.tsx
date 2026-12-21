import { useId, type ComponentProps, type CSSProperties } from "react";

import { useMorph } from "../../animate/useMorph";
import { useSprings } from "../../animate/springs";
import { cx } from "../../utils";
import { describeSeries, pathOf } from "../lineChart/series";
import "./sparkline.css";

export type SparklineProps = {
    /** Values from left to right, evenly spaced. */
    data: number[];
    /** What the line shows. Its accessible name. */
    label: string;
    /** The bottom of the scale. Defaults to the lowest value. */
    min?: number;
    /** The top of the scale. Defaults to the highest value. */
    max?: number;
    /** `"smooth"` bends through the points without overshooting any of them. */
    curve?: "linear" | "smooth";
    /** Fills the space under the line with a fade of its colour. */
    area?: boolean;
    /** A dot on the last value. */
    marker?: boolean;
    /** New data moves the line there on a spring instead of jumping. */
    animate?: boolean;
    /** How a value reads in the default summary. */
    formatValue?: (value: number) => string;
    /** The description screen readers hear. Defaults to the range and the extremes. */
    summary?: string;
} & Omit<ComponentProps<"span">, "children" | "role">;

const SIZE = 100;

const defaultFormat = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: 2 });

/** A word sized line that sits in a sentence or a table cell, in the colour of its text. */
export default function Sparkline({
    data, label, min, max, curve = "linear", area = false, marker = false, animate = true,
    formatValue = defaultFormat, summary, className, ...rest
}: SparklineProps) {
    const id = useId().replace(/\W/g, "");
    const springs = useSprings();

    const n = data.length;
    // Unlike a chart, the scale hugs the values, so a small change still reads as a shape.
    const low = min ?? Math.min(...data);
    const high = max ?? Math.max(low, ...data);
    const y = (value: number) => (high === low ? SIZE / 2 : SIZE - ((value - low) / (high - low)) * SIZE);
    const x = (i: number) => (n === 1 ? SIZE / 2 : (i / (n - 1)) * SIZE);

    const ys = useMorph(data.map(y), springs.chart, animate && !springs.reduceMotion);
    const line = pathOf(data.map((_, i): [number, number] => [x(i), ys[i]]), curve);

    return (
        <span role="img" aria-label={label} aria-describedby={`${id}-summary`} className={cx("beySparkline", className)} {...rest}>
            <svg className="beySparkline__plot" viewBox={`0 0 ${SIZE} ${SIZE}`} preserveAspectRatio="none" aria-hidden="true" focusable="false">
                {area && n > 1 && (
                    <>
                        <defs>
                            <linearGradient id={`${id}-fill`} x1={0} y1={0} x2={0} y2={1}>
                                <stop offset={0} className="beySparkline__fadeTop" />
                                <stop offset={1} className="beySparkline__fadeBottom" />
                            </linearGradient>
                        </defs>
                        <path className="beySparkline__area" d={`${line} L${x(n - 1)},${SIZE} L0,${SIZE} Z`} fill={`url(#${id}-fill)`} />
                    </>
                )}
                {n > 1 && <path className="beySparkline__line" d={line} vectorEffect="non-scaling-stroke" />}
            </svg>
            {(n === 1 || (marker && n > 1)) && (
                <span className="beySparkline__dot" style={{ "--bey-x": x(n - 1), "--bey-y": ys[n - 1] } as CSSProperties} aria-hidden="true" />
            )}
            <span id={`${id}-summary`} hidden>{summary ?? describeSeries(data, formatValue)}</span>
        </span>
    );
}
