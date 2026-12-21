import { useEffect, useId, useRef, useState, type ComponentProps, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";

import { useInView } from "../../animate/motion";
import { useMorph } from "../../animate/useMorph";
import { useSprings } from "../../animate/springs";
import { announce } from "../../state/announce";
import { cx, mergeRef } from "../../utils";
import ChartTable from "../../charts/ChartTable";
import "./donutChart.css";

export type DonutChartPart = {
    label: string;
    value: number;
    /** Any CSS colour. Defaults to the next `--color-chart-*` token. */
    color?: string;
};

export type DonutChartProps = {
    /** The parts, clockwise from the top. Negative values count as 0. */
    data: DonutChartPart[];
    /** What the chart shows, in a sentence. Its accessible name. */
    label: string;
    /** What the centre shows at rest. Defaults to the total. */
    center?: ReactNode;
    /** The caption under the total. */
    totalLabel?: string;
    /** Ring width as a share of the radius, 0.05 to 0.9. */
    thickness?: number;
    /** Space between parts, in hundredths of the chart width. */
    gap?: number;
    /** A list of every part with its swatch, value and share. */
    legend?: boolean;
    /** Sweeps the ring in clockwise the first time it scrolls into view. */
    drawIn?: boolean;
    /** New data moves the parts there on a spring instead of jumping. */
    animate?: boolean;
    /** Pointer and arrow keys read each part. Off, it is a plain image. */
    interactive?: boolean;
    /** How a value reads, on screen and to screen readers. */
    formatValue?: (value: number) => string;
    /** How a share from 0 to 1 reads. */
    formatPercent?: (share: number) => string;
    /** The description screen readers hear. Defaults to the total and the largest part. */
    summary?: string;
    /** Added to the description when it is interactive. */
    keyHint?: string;
    /** Shows the parts as a table in the chart's box instead of the ring and legend. */
    showTable?: boolean;
    /** The table's header over the part names. */
    nameHeader?: string;
    /** The table's header over the values. */
    valueHeader?: string;
    /** The table's header over the shares. */
    shareHeader?: string;
} & Omit<ComponentProps<"div">, "children" | "role">;

// The ring sits in a 100 unit box centred on 0, with room left for the lifted part.
const RADIUS = 46;
const TAU = Math.PI * 2;
const PATTERNS = 6;

const defaultFormat = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: 2 });
const defaultPercent = (share: number) => `${Math.round(share * 100)}%`;

const point = (r: number, a: number) => `${r * Math.cos(a)},${r * Math.sin(a)}`;

/** One ring segment from `start` to `end` (0 to 1, clockwise from the top), its edges `gap` apart. */
export function arcPath(start: number, end: number, outer: number, inner: number, gap = 0) {
    const span = (end - start) * TAU;
    if (span <= 0) return "";
    if (span >= TAU - 1e-9) {
        const ring = (r: number, sweep: number) => `M0,${-r} A${r},${r} 0 1 ${sweep} 0,${r} A${r},${r} 0 1 ${sweep} 0,${-r} Z`;
        return `${ring(outer, 1)} ${ring(inner, 0)}`;
    }
    // Pads by the same length at both radii, so the gap has parallel sides.
    const pad = (r: number) => Math.min(span / 2, gap / 2 / r);
    const [po, pi] = [pad(outer), pad(inner)];
    if (span - 2 * po <= 0) return "";
    const a0 = start * TAU - Math.PI / 2;
    const a1 = end * TAU - Math.PI / 2;
    const large = (p: number) => (span - 2 * p > Math.PI ? 1 : 0);
    return `M${point(outer, a0 + po)} A${outer},${outer} 0 ${large(po)} 1 ${point(outer, a1 - po)}`
        + ` L${point(inner, a1 - pi)} A${inner},${inner} 0 ${large(pi)} 0 ${point(inner, a0 + pi)} Z`;
}

// The table holds every part, so the description stays short.
function describe(parts: { label: string; value: number }[], total: number, format: (v: number) => string, percent: (s: number) => string) {
    if (!total) return "No values.";
    const top = parts.reduce((a, b) => (b.value > a.value ? b : a));
    return `${parts.length} ${parts.length === 1 ? "part" : "parts"}, total ${format(total)}. Largest: ${top.label} ${format(top.value)} (${percent(top.value / total)}).`;
}

/** Parts of a whole as a ring, with an optional legend. */
export default function DonutChart({
    data, label, center, totalLabel = "Total", thickness = 0.28, gap = 1.5,
    legend = true, drawIn = true, animate = true, interactive = true,
    formatValue = defaultFormat, formatPercent = defaultPercent, summary, keyHint = "Arrow keys read each part.",
    showTable = false, nameHeader = "Part", valueHeader = "Value", shareHeader = "Share",
    className, ref, onPointerOver, onPointerDown, onPointerLeave, onKeyDown, onBlur, ...rest
}: DonutChartProps) {
    const own = useRef<HTMLDivElement>(null);
    const id = useId().replace(/\W/g, "");
    const springs = useSprings();
    const inView = useInView(own, { once: true, amount: 0.3 });
    const [active, setActive] = useState<number | null>(null);

    const parts = data.map((p) => ({ ...p, value: Math.max(0, p.value) }));
    const n = parts.length;
    const total = parts.reduce((sum, p) => sum + p.value, 0);
    const ends = parts.reduce<number[]>((acc, p) => [...acc, (acc[acc.length - 1] ?? 0) + (total ? p.value / total : 0)], []);
    const shown = useMorph(ends, springs.chart, animate && !springs.reduceMotion);
    const inner = RADIUS * (1 - Math.min(0.9, Math.max(0.05, thickness)));
    // A lone full ring has no gap to leave and no side to lift towards.
    const several = parts.filter((p) => p.value > 0).length > 1;
    const space = several ? gap : 0;

    // The table is always there for screen readers, so the chart is a group they can enter,
    // or a plain div whose ring is the image.
    const group = interactive && !showTable;
    const scrub = group && total > 0;
    const current = active !== null && active < n ? active : null;
    const share = (i: number) => (total ? parts[i].value / total : 0);

    // A tap keeps its part until a press lands outside the chart.
    const showing = current !== null;
    useEffect(() => {
        if (!showing) return;
        const away = (e: Event) => {
            if (!own.current?.contains(e.target as Node)) setActive(null);
        };
        document.addEventListener("pointerdown", away);
        return () => document.removeEventListener("pointerdown", away);
    }, [showing]);

    const indexOf = (e: PointerEvent<HTMLDivElement>) => {
        const hit = (e.target as Element).closest?.("[data-bey-index]");
        return hit && e.currentTarget.contains(hit) ? Number(hit.getAttribute("data-bey-index")) : null;
    };

    const keyMove = (key: string, from: number | null) => {
        if (key === "Home") return 0;
        if (key === "End") return n - 1;
        const step = ({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 } as Record<string, number>)[key];
        if (!step) return null;
        // A ring has no ends, so the keys wrap round it.
        return from === null ? (step > 0 ? 0 : n - 1) : (from + step + n) % n;
    };

    const look = (i: number) => ({
        "--bey-donut-chart-color": parts[i].color ?? `var(--color-chart-${(i % 6) + 1})`,
        "--bey-donut-chart-pattern": `url(#${id}-p${i % PATTERNS})`,
    }) as CSSProperties;

    return (
        <div
            ref={mergeRef(own, ref)}
            role={group ? "group" : undefined}
            aria-label={group ? label : undefined}
            aria-describedby={group ? `${id}-summary` : undefined}
            tabIndex={scrub ? 0 : undefined}
            className={cx("beyDonutChart", scrub && "beyDonutChart--interactive", className)}
            data-state={drawIn ? (inView ? "shown" : "hidden") : undefined}
            data-active={current !== null ? "" : undefined}
            onPointerOver={(e) => {
                onPointerOver?.(e);
                const i = scrub && e.pointerType === "mouse" ? indexOf(e) : null;
                if (i !== null) setActive(i);
            }}
            onPointerDown={(e) => {
                onPointerDown?.(e);
                if (scrub && !e.defaultPrevented) setActive(indexOf(e));
            }}
            onPointerLeave={(e) => { onPointerLeave?.(e); if (e.pointerType === "mouse") setActive(null); }}
            onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => {
                onKeyDown?.(e);
                const next = scrub && !e.defaultPrevented ? keyMove(e.key, current) : null;
                if (next === null) return;
                e.preventDefault();
                setActive(next);
                announce(`${parts[next].label}: ${formatValue(parts[next].value)}, ${formatPercent(share(next))}`);
            }}
            onBlur={(e) => { onBlur?.(e); setActive(null); }}
            {...rest}
        >
            {!showTable && <div
                className="beyDonutChart__ring"
                style={{ "--bey-donut-chart-hole": inner } as CSSProperties}
                {...(group ? {} : { role: "img", "aria-label": label, "aria-describedby": `${id}-summary` })}
            >
                <svg className="beyDonutChart__plot" viewBox="-50 -50 100 100" aria-hidden="true" focusable="false">
                    <defs>
                        <pattern id={`${id}-p0`} width={4} height={4} patternUnits="userSpaceOnUse">
                            <rect className="beyDonutChart__ink" width={4} height={4} />
                        </pattern>
                        <pattern id={`${id}-p1`} width={4} height={4} patternUnits="userSpaceOnUse">
                            <path className="beyDonutChart__hatch" d="M-1,1 l2,-2 M0,4 l4,-4 M3,5 l2,-2" />
                        </pattern>
                        <pattern id={`${id}-p2`} width={4} height={4} patternUnits="userSpaceOnUse">
                            <path className="beyDonutChart__hatch" d="M-1,3 l2,2 M0,0 l4,4 M3,-1 l2,2" />
                        </pattern>
                        <pattern id={`${id}-p3`} width={4} height={4} patternUnits="userSpaceOnUse">
                            <path className="beyDonutChart__hatch" d="M0,2 H4" />
                        </pattern>
                        <pattern id={`${id}-p4`} width={4} height={4} patternUnits="userSpaceOnUse">
                            <circle className="beyDonutChart__ink" cx={2} cy={2} r={0.9} />
                        </pattern>
                        <pattern id={`${id}-p5`} width={4} height={4} patternUnits="userSpaceOnUse">
                            <path className="beyDonutChart__hatch" d="M0,0 l4,4 M0,4 l4,-4" />
                        </pattern>
                    </defs>
                    {!total && <path className="beyDonutChart__track" d={arcPath(0, 1, RADIUS, inner)} fillRule="evenodd" />}
                    {parts.map((_, i) => {
                        const from = shown[i - 1] ?? 0;
                        const mid = ((from + shown[i]) / 2) * TAU - Math.PI / 2;
                        const lift = several ? 1 : 0;
                        return (
                            <path
                                key={i}
                                className="beyDonutChart__segment"
                                d={arcPath(from, shown[i], RADIUS, inner, space)}
                                fillRule="evenodd"
                                data-bey-index={i}
                                data-active={current === i ? "" : undefined}
                                style={{ ...look(i), "--bey-dx": lift * Math.cos(mid), "--bey-dy": lift * Math.sin(mid) } as CSSProperties}
                            />
                        );
                    })}
                </svg>
                <div className="beyDonutChart__center" aria-hidden="true">
                    {current !== null ? (
                        <>
                            <span className="beyDonutChart__value">{formatValue(parts[current].value)}</span>
                            <span className="beyDonutChart__caption">{parts[current].label}</span>
                            <span className="beyDonutChart__caption">{formatPercent(share(current))}</span>
                        </>
                    ) : center !== undefined ? center : (
                        <>
                            <span className="beyDonutChart__value">{formatValue(total)}</span>
                            <span className="beyDonutChart__caption">{totalLabel}</span>
                        </>
                    )}
                </div>
            </div>}

            {/* Hidden from screen readers, which read the table instead. */}
            {!showTable && legend && n > 0 && (
                <ul className="beyDonutChart__legend" aria-hidden="true">
                    {parts.map((part, i) => (
                        <li key={i} className="beyDonutChart__item" data-bey-index={i} data-active={current === i ? "" : undefined}>
                            <svg className="beyDonutChart__swatch" viewBox="0 0 8 8" aria-hidden="true" focusable="false">
                                <rect width={8} height={8} rx={2} style={look(i)} />
                            </svg>
                            <span className="beyDonutChart__name">{part.label}</span>
                            <span className="beyDonutChart__amount">{formatValue(part.value)}</span>
                            <span className="beyDonutChart__share">{formatPercent(share(i))}</span>
                        </li>
                    ))}
                </ul>
            )}
            <ChartTable
                caption={label}
                rows={parts.map((part, i) => [part.label, formatValue(part.value), formatPercent(share(i))])}
                nameHeader={nameHeader}
                valueHeader={[valueHeader, shareHeader]}
                visible={showTable}
                describedBy={showTable ? `${id}-summary` : undefined}
            />
            <span id={`${id}-summary`} hidden>
                {summary ?? describe(parts, total, formatValue, formatPercent)}{scrub ? ` ${keyHint}` : ""}
            </span>
        </div>
    );
}
