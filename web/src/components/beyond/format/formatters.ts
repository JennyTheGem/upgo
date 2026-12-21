/** A BCP 47 tag, or a list. Undefined uses the browser's. */
export type Locale = string | string[] | undefined;

export type UnitDisplay = "long" | "short" | "narrow";

// Intl formatters are slow to build, so each locale and options pair is built once.
const cache = new Map<string, unknown>();

function cached<T>(key: unknown[], make: () => T): T {
    const id = JSON.stringify(key);
    if (!cache.has(id)) cache.set(id, make());
    return cache.get(id) as T;
}

const numberFormat = (locale: Locale, options: Intl.NumberFormatOptions) =>
    cached(["number", locale, options], () => new Intl.NumberFormat(locale, options));

const unitFormat = (locale: Locale, unit: string, unitDisplay: UnitDisplay, maximumFractionDigits = 0) =>
    numberFormat(locale, { style: "unit", unit, unitDisplay, maximumFractionDigits });

const BYTE_UNITS = ["byte", "kilobyte", "megabyte", "gigabyte", "terabyte", "petabyte"];

export type BytesOptions = {
    locale?: Locale;
    unitDisplay?: UnitDisplay;
    /** 1024 as most file managers count, or 1000 as storage vendors do. */
    base?: 1000 | 1024;
};

/** A byte size as "1,023 bytes" or "1.5 kB". Whole bytes, one decimal above. Empty for NaN or Infinity. */
export function formatBytes(bytes: number, { locale, unitDisplay = "short", base = 1024 }: BytesOptions = {}): string {
    if (!Number.isFinite(bytes)) return "";
    let value = bytes;
    let i = 0;
    // Steps up early when one decimal would round to a full unit, so "1,024 kB" never shows.
    while (i < BYTE_UNITS.length - 1 && Math.abs(value) >= base - 0.05) {
        value /= base;
        i++;
    }
    // The short form of "byte" does not pluralize, the long one does.
    const display = i === 0 && unitDisplay === "short" ? "long" : unitDisplay;
    return unitFormat(locale, BYTE_UNITS[i], display, i ? 1 : 0).format(value);
}

/** A count in compact form: "999", "1.2K", "3.4M". Empty for NaN or Infinity. */
export function formatCount(n: number, { locale }: { locale?: Locale } = {}): string {
    return Number.isFinite(n) ? numberFormat(locale, { notation: "compact" }).format(n) : "";
}

export type DurationOptions = {
    locale?: Locale;
    /** `"text"` reads "1 hr, 2 min", `"clock"` reads "1:02:03". */
    style?: "text" | "clock";
    /** How the text form's unit names read. */
    unitDisplay?: UnitDisplay;
};

type DurationFormatLike = new (locale: Locale, options: { style: UnitDisplay }) => { format(duration: Record<string, number>): string };

/** A length of time in seconds, floored to whole seconds. Empty for NaN or Infinity. */
export function formatDuration(seconds: number, { locale, style = "text", unitDisplay = "short" }: DurationOptions = {}): string {
    if (!Number.isFinite(seconds)) return "";
    const total = Math.floor(Math.abs(seconds));
    const sign = seconds < 0 && total > 0 ? "-" : "";
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;

    if (style === "clock") {
        const two = numberFormat(locale, { minimumIntegerDigits: 2, useGrouping: false });
        const lead = numberFormat(locale, { useGrouping: false });
        return sign + (h ? `${lead.format(h)}:${two.format(m)}:${two.format(s)}` : `${lead.format(m)}:${two.format(s)}`);
    }

    if (!total) return unitFormat(locale, "second", unitDisplay).format(0);
    const DurationFormat = (Intl as unknown as { DurationFormat?: DurationFormatLike }).DurationFormat;
    if (DurationFormat) {
        const format = cached(["duration", locale, unitDisplay], () => new DurationFormat(locale, { style: unitDisplay }));
        return sign + format.format({ hours: h, minutes: m, seconds: s });
    }
    const parts = ([["hour", h], ["minute", m], ["second", s]] as const).filter(([, v]) => v);
    const list = cached(["list", locale, unitDisplay], () => new Intl.ListFormat(locale, { style: unitDisplay, type: "unit" }));
    return sign + list.format(parts.map(([unit, v]) => unitFormat(locale, unit, unitDisplay).format(v)));
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const MONTH = 30.4375 * DAY;
const YEAR = 365.25 * DAY;

// [unit, its length, the distance it is used below]. Each limit sits where the
// rounded value would reach the next unit, so "60 minutes ago" never shows.
const STEPS: [Intl.RelativeTimeFormatUnit, number, number][] = [
    ["second", SECOND, 59.5 * SECOND],
    ["minute", MINUTE, 59.5 * MINUTE],
    ["hour", HOUR, 23.5 * HOUR],
    ["day", DAY, 6.5 * DAY],
    ["week", WEEK, MONTH],
    ["month", MONTH, 11.5 * MONTH],
    ["year", YEAR, Infinity],
];

/** The value and unit for a distance in ms, negative in the past. */
export function relativeParts(diff: number): [number, Intl.RelativeTimeFormatUnit] {
    const [unit, size] = STEPS.find(([, , below]) => Math.abs(diff) < below) ?? STEPS[STEPS.length - 1];
    return [Math.round(diff / size), unit];
}

export type RelativeOptions = {
    locale?: Locale;
    /** `"auto"` says "yesterday" and "now", `"always"` says "1 day ago". */
    numeric?: "auto" | "always";
    unitDisplay?: UnitDisplay;
};

/** "3 minutes ago" or "in 2 days", measured from `now`. Empty for a date that does not parse. */
export function formatRelative(date: Date | number | string, now = Date.now(), { locale, numeric = "auto", unitDisplay = "long" }: RelativeOptions = {}): string {
    const diff = new Date(date).getTime() - now;
    if (!Number.isFinite(diff)) return "";
    const [value, unit] = relativeParts(diff);
    return cached(["relative", locale, numeric, unitDisplay], () => new Intl.RelativeTimeFormat(locale, { numeric, style: unitDisplay })).format(value, unit);
}
