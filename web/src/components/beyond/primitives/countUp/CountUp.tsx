import { useRef, useState, type ComponentProps } from "react";

import { useInView } from "../../animate/motion";
import { useMorph } from "../../animate/useMorph";
import { useSprings } from "../../animate/springs";
import { cx, mergeRef } from "../../utils";
import "./countUp.css";

export type CountUpProps = {
    /** The number to count to. A change counts on from what shows now. */
    value: number;
    /** What shows until it first comes into view. */
    from?: number;
    /** Digits after the point, the same on every frame. Defaults to as many as the value has once formatted. */
    decimals?: number;
    /** A BCP 47 tag, or a list. Defaults to the browser's. */
    locale?: string | string[];
    /** Intl.NumberFormat options: currency, percent, units, compact. */
    formatOptions?: Intl.NumberFormatOptions;
    /** Replaces the formatter. Gets the number rounded to `decimals`. */
    format?: (n: number) => string;
    /** How much of it must be in view (0 to 1) before it counts. */
    amount?: number;
    /** Counts again from `from` each time it comes back into view, after it has fully left. */
    replay?: boolean;
} & Omit<ComponentProps<"span">, "children">;

/** A number that counts to its value on a spring, once it is in view. */
export default function CountUp({ value, from = 0, decimals, locale, formatOptions, format, amount = 0.5, replay = false, className, ref, ...rest }: CountUpProps) {
    const own = useRef<HTMLSpanElement>(null);
    const springs = useSprings();
    const inView = useInView(own, { once: !replay, amount });
    // replay resets only once fully out of view, so the count never runs back down on screen.
    const anyInView = useInView(own, { amount: 0 });
    const [counted, setCounted] = useState(false);
    if (inView && !counted) setCounted(true);
    if (replay && counted && !inView && !anyInView) setCounted(false);

    // A NaN or Infinity never enters the spring, so it cannot stick there.
    const on = !springs.reduceMotion && Number.isFinite(value) && Number.isFinite(from);
    const [shown] = useMorph([(replay ? counted : inView) || !on ? value : from], springs.count, on);

    // Every frame keeps the final value's decimals, so the digit count never flickers.
    const digits = decimals ?? (new Intl.NumberFormat(locale, formatOptions).formatToParts(value).find((p) => p.type === "fraction")?.value.length ?? 0);
    const formatter = new Intl.NumberFormat(locale, { ...formatOptions, minimumFractionDigits: digits, maximumFractionDigits: digits });
    const text = (n: number) => (format ? format(Number(n.toFixed(digits))) : formatter.format(n));

    // The final value is what assistive tech and the clipboard read, and it holds the width.
    return (
        <span ref={mergeRef(own, ref)} className={cx("beyCountUp", className)} {...rest}>
            <span className="beyCountUp__value">{text(value)}</span>
            <span className="beyCountUp__count" aria-hidden="true">{text(shown)}</span>
        </span>
    );
}
