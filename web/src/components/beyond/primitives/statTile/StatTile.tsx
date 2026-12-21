import { useEffect, useRef, type ComponentProps, type MouseEventHandler, type ReactNode } from "react";

import { formatBytes, formatCount, formatDuration } from "../../format/formatters";
import { AlertGlyph, ArrowGlyph, MinusGlyph } from "../../icon/statusGlyphs";
import { announce } from "../../state/announce";
import { cx } from "../../utils";
import CountUp from "../countUp/CountUp";
import Skeleton from "../skeleton/Skeleton";
import Sparkline from "../sparkline/Sparkline";
import "./statTile.css";

/** A named format, or your own function. */
export type StatFormat = "number" | "percent" | "count" | "bytes" | "duration" | ((n: number) => string);

export type StatTileProps = {
    /** What the number counts. Also the link or button text on a linked tile. */
    label: ReactNode;
    /** The number. Null or undefined shows the empty state. A change counts on from what shows now. */
    value?: number | null;
    /** Where the first count starts. Defaults to the value, so it only counts on changes. */
    from?: number;
    /** How the value reads. `"percent"` takes a fraction, `"duration"` seconds, `"bytes"` bytes. */
    format?: StatFormat;
    /** A BCP 47 tag, or a list. Defaults to the browser's. */
    locale?: string | string[];
    /** Intl.NumberFormat options for the `"number"` and `"percent"` formats. */
    formatOptions?: Intl.NumberFormatOptions;
    /** The change since the period before, signed. With the default format a fraction: 0.12 reads +12%. */
    change?: number | null;
    /** How the change reads, without its sign. */
    changeFormat?: StatFormat;
    /** Which direction is good. `"down"` for things like errors, `"none"` keeps the change uncoloured. */
    positive?: "up" | "down" | "none";
    /** What the change compares against, such as "vs last week". */
    period?: ReactNode;
    /** Values over time, drawn as a sparkline. Pass an empty array while loading to keep its room. */
    trend?: number[];
    /** The sparkline's accessible name. */
    trendLabel?: string;
    /** "loading" draws skeletons in the same box, "error" shows `errorLabel`. */
    status?: "idle" | "loading" | "error";
    errorLabel?: string;
    /** Shown when there is no value. */
    emptyLabel?: string;
    upLabel?: string;
    downLabel?: string;
    flatLabel?: string;
    /** The whole tile links here. */
    href?: string;
    /** The whole tile is a button, or with `href` a link that also runs this. */
    onClick?: MouseEventHandler<HTMLElement>;
} & Omit<ComponentProps<"div">, "children" | "onClick">;

function formatterOf(format: StatFormat, locale: StatTileProps["locale"], options?: Intl.NumberFormatOptions): (n: number) => string {
    if (typeof format === "function") return format;
    if (format === "count") return (n) => formatCount(n, { locale });
    if (format === "bytes") return (n) => formatBytes(n, { locale });
    if (format === "duration") return (n) => formatDuration(n, { locale });
    const intl = new Intl.NumberFormat(locale, format === "percent" ? { style: "percent", maximumFractionDigits: 1, ...options } : options);
    return (n) => intl.format(n);
}

/** A single figure with its label, the change against a period in words and glyphs, and an optional sparkline. */
export default function StatTile({
    label,
    value,
    from,
    format = "number",
    locale,
    formatOptions,
    change,
    changeFormat = "percent",
    positive = "up",
    period,
    trend,
    trendLabel = "Trend",
    status = "idle",
    errorLabel = "Could not load this figure",
    emptyLabel = "Nothing recorded yet",
    upLabel = "up",
    downLabel = "down",
    flatLabel = "no change",
    href,
    onClick,
    className,
    ...rest
}: StatTileProps) {
    const labelRef = useRef<HTMLParagraphElement>(null);
    const loading = status === "loading";
    const failed = status === "error";
    const empty = !loading && !failed && (value == null || !Number.isFinite(value));
    const shows = !loading && !failed && !empty;

    // Only a tile that fails after it showed something speaks; a page of tiles failing on load stays quiet.
    const wasFailed = useRef(failed);
    const showed = useRef(false);
    useEffect(() => {
        if (failed && !wasFailed.current && showed.current) announce(`${labelRef.current?.textContent ?? ""}: ${errorLabel}`);
        wasFailed.current = failed;
        if (!loading && !failed) showed.current = true;
    }, [failed, loading, errorLabel]);

    // A change that rounds to zero reads as flat, so "+0%" never shows.
    const fmtChange = formatterOf(changeFormat, locale);
    const hasChange = shows && change != null && Number.isFinite(change);
    const amount = hasChange ? fmtChange(Math.abs(change)) : "";
    const trendDir = !hasChange ? undefined : amount === fmtChange(0) ? "flat" : change > 0 ? "up" : "down";
    const tone = !trendDir || trendDir === "flat" || positive === "none" ? "neutral" : trendDir === positive ? "good" : "bad";

    const counter = typeof format === "string" && (format === "number" || format === "percent")
        ? { formatOptions: format === "percent" ? { style: "percent" as const, ...formatOptions } : formatOptions }
        : { format: formatterOf(format, locale) };

    const hit = href !== undefined
        ? <a href={href} onClick={onClick} className="beyStatTile__hit">{label}</a>
        : onClick
            ? <button type="button" onClick={onClick} className="beyStatTile__hit">{label}</button>
            : null;

    let figure: ReactNode;
    if (loading) figure = <Skeleton shape="text" className="beyStatTile__skeleton" />;
    else if (failed) figure = <span className="beyStatTile__note beyStatTile__note--error"><AlertGlyph />{errorLabel}</span>;
    else if (empty) figure = <span className="beyStatTile__note">{emptyLabel}</span>;
    else figure = <CountUp value={value!} from={from ?? value!} locale={locale} {...counter} />;

    return (
        <div
            aria-busy={loading || undefined}
            data-status={status}
            data-trend={trendDir}
            data-tone={hasChange ? tone : undefined}
            className={cx("beyStatTile", "ui-content-container", "outfit", hit && "beyStatTile--linked", className)}
            {...rest}
        >
            <div className="beyStatTile__text">
                <p ref={labelRef} className="beyStatTile__label">{hit ?? label}</p>
                <p className="beyStatTile__value">{figure}</p>
                <p className="beyStatTile__change">
                    {loading && <Skeleton shape="text" className="beyStatTile__skeleton beyStatTile__skeleton--change" />}
                    {hasChange && (
                        <>
                            <span className="sr-only">{trendDir === "flat" ? flatLabel : `${trendDir === "up" ? upLabel : downLabel} ${amount}`}</span>
                            <span className="beyStatTile__delta" aria-hidden="true">
                                <span className="beyStatTile__glyph">{trendDir === "flat" ? <MinusGlyph /> : <ArrowGlyph />}</span>
                                {trendDir === "up" ? "+" : trendDir === "down" ? "−" : ""}{amount}
                            </span>
                        </>
                    )}
                    {shows && period != null && <span className="beyStatTile__period"> {period}</span>}
                </p>
            </div>
            {trend && (
                loading ? <Skeleton className="beyStatTile__trend" />
                    : shows && trend.length > 0 ? <Sparkline className="beyStatTile__trend" data={trend} label={trendLabel} curve="smooth" marker />
                        : <span className="beyStatTile__trend" aria-hidden="true" />
            )}
        </div>
    );
}
