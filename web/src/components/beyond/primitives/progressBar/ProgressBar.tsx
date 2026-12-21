import { useEffect, useId, type ComponentProps, type CSSProperties, type ReactNode, type Ref } from "react";

import { useSprings } from "../../animate/springs";
import { useMorph } from "../../animate/useMorph";
import { cx } from "../../utils";
import "./progressBar.css";

export type ProgressPart = {
    value: number;
    label: ReactNode;
    /** Any CSS colour. Defaults to the chart colours in order. */
    color?: string;
    /** Diagonal stripes, for a part that is set aside, such as dropped work. */
    hatch?: boolean;
    /** Listed in the legend but not drawn in the bar. */
    legendOnly?: boolean;
};

export type ProgressBarProps = {
    /** Done so far, from 0 to max. Leave out for indeterminate work. With parts, defaults to their sum. */
    value?: number;
    max?: number;
    /** Visible text over the bar, also its accessible name. */
    label?: ReactNode;
    /** Shows the percentage, or valueText. */
    showValue?: boolean;
    /** Where the value sits: in the label row, or after the bar on its line. */
    valuePosition?: "top" | "end";
    /** Read instead of the percentage, such as "3 of 12 files". */
    valueText?: string;
    size?: "sm" | "md" | "lg";
    /** Fill colour. The caller still says the outcome in words. */
    tone?: "accent" | "success" | "warning" | "danger";
    /** A lighter fill ahead of the value, such as loaded but not yet played. */
    buffer?: number;
    /** Splits the bar into this many equal steps. */
    segments?: number;
    /** Stacked fills, such as done, next and later. Replaces the single fill. */
    parts?: ProgressPart[];
    /** Lists the parts under the bar with their values. */
    legend?: boolean;
    className?: string;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "role" | "ref" | "children">;

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const partColor = (part: ProgressPart, i: number) => part.color ?? `var(--color-chart-${(i % 6) + 1})`;

/** The buffer and the fill, for one stretch of the bar holding fractions f and b of it. */
function Fills({ f, b }: { f: number; b?: number }) {
    return (
        <>
            {b !== undefined && <div className="beyProgress__buffer" style={{ "--bey-progress": b } as CSSProperties} />}
            <div className="beyProgress__fill" style={{ "--bey-progress": f } as CSSProperties} />
        </>
    );
}

export default function ProgressBar({
    value,
    max = 100,
    label,
    showValue = false,
    valuePosition = "top",
    valueText,
    size = "md",
    tone = "accent",
    buffer,
    segments,
    parts,
    legend = true,
    className,
    ref,
    "aria-label": ariaLabel,
    "aria-labelledby": labelledBy,
    "aria-describedby": describedBy,
    ...rest
}: ProgressBarProps) {
    const labelId = useId();
    const springs = useSprings();
    const legendId = useId();
    const drawn = parts?.flatMap((part, i) => (!part.legendOnly && part.value > 0 ? [{ part, i }] : [])) ?? [];
    const current = value ?? (parts ? drawn.reduce((sum, d) => sum + d.part.value, 0) : undefined);
    const determinate = current !== undefined && Number.isFinite(current);
    const scale = max || 1;
    const fraction = determinate ? clamp01(current / scale) : 0;
    const bufferFraction = determinate && buffer !== undefined && Number.isFinite(buffer) ? clamp01(buffer / scale) : undefined;
    const text = valueText ?? (determinate ? `${Math.round(fraction * 100)}%` : undefined);
    const steps = determinate && !parts && segments !== undefined && segments > 1 ? Math.floor(segments) : 0;
    const showLegend = legend && !!parts?.length;

    const named = label !== undefined || ariaLabel !== undefined || labelledBy !== undefined;
    useEffect(() => {
        if (import.meta.env.DEV && !named) console.warn("[ProgressBar] has no label, so it is announced as an unnamed progress bar.");
    }, [named]);

    // Hidden: the bar already reads it as its value.
    const valueNode = showValue && text ? <span className="beyProgress__value" aria-hidden="true">{text}</span> : null;
    const atEnd = valuePosition === "end";

    // Each drawn part's share of the bar, cut off where the bar is full.
    const shares = drawn.map(({ part }) => clamp01(part.value / scale));
    for (let i = 0, room = 1; i < shares.length; room -= shares[i], i++) shares[i] = Math.min(shares[i], room);

    // The drawn fractions follow springs, retargeted from where they are; aria keeps the real value.
    // Separate calls, so a buffer or part coming or going never shifts the other values' slots.
    const on = !springs.reduceMotion;
    const f = clamp01(useMorph([fraction], springs.chart, on)[0]);
    const b = useMorph(bufferFraction === undefined ? [] : [bufferFraction], springs.chart, on).map(clamp01)[0];
    const grow = useMorph(shares, springs.chart, on).map(clamp01);
    const filled = grow.reduce((sum, s) => sum + s, 0);

    const track = (
        <div
            role="progressbar"
            aria-label={ariaLabel}
            aria-labelledby={labelledBy ?? (label !== undefined ? labelId : undefined)}
            aria-describedby={cx(describedBy, showLegend && legendId) || undefined}
            aria-valuemin={determinate ? 0 : undefined}
            aria-valuemax={determinate ? max : undefined}
            aria-valuenow={determinate ? Math.min(max, Math.max(0, current)) : undefined}
            aria-valuetext={determinate ? valueText : undefined}
            className={cx("beyProgress__track", (parts || steps > 0) && "beyProgress__track--split")}
        >
            {parts ? (
                <>
                    {/* A part with no room left is skipped, or its gap would still show. */}
                    {drawn.map(({ part, i }, n) =>
                        grow[n] > 1e-6 && (
                            <div
                                key={i}
                                className={cx("beyProgress__part", part.hatch && "beyProgress__part--hatch")}
                                style={{ "--bey-part": partColor(part, i), flexGrow: grow[n] } as CSSProperties}
                            />
                        ),
                    )}
                    {1 - filled > 1e-6 && <div className="beyProgress__rest" style={{ flexGrow: 1 - filled }} />}
                </>
            ) : steps > 0 ? (
                Array.from({ length: steps }, (_, i) => (
                    <div key={i} className="beyProgress__segment">
                        <Fills f={clamp01(f * steps - i)} b={b === undefined ? undefined : clamp01(b * steps - i)} />
                    </div>
                ))
            ) : (
                <Fills f={f} b={b} />
            )}
        </div>
    );

    return (
        <div
            {...rest}
            ref={ref}
            className={cx("beyProgress", `beyProgress--${size}`, `beyProgress--${tone}`, !determinate && "beyProgress--indeterminate", className)}
        >
            {(label !== undefined || (!atEnd && valueNode)) && (
                <div className="beyProgress__head">
                    {label !== undefined && <span id={labelId} className="beyProgress__label">{label}</span>}
                    {!atEnd && valueNode}
                </div>
            )}
            {atEnd && valueNode ? (
                <div className="beyProgress__row">
                    {track}
                    {valueNode}
                </div>
            ) : (
                track
            )}
            {showLegend && (
                <ul id={legendId} className="beyProgress__legend">
                    {parts!.map((part, i) => (
                        <li key={i} className="beyProgress__legendItem">
                            <span
                                className={cx("beyProgress__swatch", part.hatch && "beyProgress__part--hatch")}
                                style={{ "--bey-part": partColor(part, i) } as CSSProperties}
                                aria-hidden="true"
                            />
                            <strong className="beyProgress__legendValue">{part.value.toLocaleString()}</strong>{" "}
                            <span className="beyProgress__legendLabel">{part.label}</span>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}
