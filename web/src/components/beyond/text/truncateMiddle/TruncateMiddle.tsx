import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from "react";

import { useSettledResize } from "../../measure/useSettledResize";
import Tooltip from "../../primitives/tooltip/Tooltip";
import { cx, graphemes, mergeRef } from "../../utils";
import { defaultKeepEnd, middleCut, type Cut } from "./truncate";
import "./truncateMiddle.css";

export type TruncateMiddleProps = {
    /** The full text. Screen readers, copy and the tooltip always get all of it. */
    text: string;
    /** Characters always kept at the end while there is room. Defaults to the last path segment, or the file extension. */
    keepEnd?: number;
    /** Shows the full text in a tooltip while it is clipped. The line then takes focus, so a keyboard reaches it too; inside a link or button the tooltip waits for a hover or a long press. */
    tooltip?: boolean;
} & Omit<ComponentProps<"span">, "children">;

const px = (v: string) => parseFloat(v) || 0;

/**
 * One line cut in the middle: `site-photos-20…final.zip`. Fits the width of
 * its box and fits again when the box or the font changes. The cut part stays in the page,
 * only hidden, so reading and copying give the whole text.
 */
export default function TruncateMiddle({ text, keepEnd, tooltip = true, className, ref, ...props }: TruncateMiddleProps) {
    const boxRef = useRef<HTMLSpanElement>(null);
    const parts = useMemo(() => graphemes(text), [text]);
    const keep = keepEnd ?? defaultKeepEnd(parts);
    const [cut, setCut] = useState<Cut | null>(null);
    // Inside a link or button, focus belongs to that control, not a second stop in it.
    const [nested, setNested] = useState(false);

    const fit = useCallback(() => {
        const box = boxRef.current;
        if (!box) return;
        const css = getComputedStyle(box);
        const room = box.getBoundingClientRect().width - px(css.paddingLeft) - px(css.paddingRight) - px(css.borderLeftWidth) - px(css.borderRightWidth);
        // A probe in the box itself, so font and letter spacing match, gone before paint.
        const probe = document.createElement("span");
        probe.className = "beyTruncMid__probe";
        box.append(probe);
        const fits = (s: string) => {
            probe.textContent = s;
            return probe.getBoundingClientRect().width <= room + 0.05;
        };
        const next = fits(text) ? null : middleCut(parts.length, keep, ({ head, tail }) =>
            fits(parts.slice(0, head).join("") + "…" + parts.slice(parts.length - tail).join("")));
        probe.remove();
        setCut((prev) => (prev?.head === next?.head && prev?.tail === next?.tail ? prev : next));
    }, [text, parts, keep]);

    useLayoutEffect(() => {
        setNested(!!boxRef.current?.parentElement?.closest("a[href], button, [role=button], [role=link], [role=option], [role=menuitem], [tabindex]:not([tabindex^='-'])"));
    }, []);

    useLayoutEffect(() => {
        fit();
        const fonts = typeof document !== "undefined" ? document.fonts : undefined;
        fonts?.addEventListener?.("loadingdone", fit);
        return () => fonts?.removeEventListener?.("loadingdone", fit);
    }, [fit]);
    useSettledResize(boxRef, fit, 0);

    const clipped = cut !== null;
    const head = clipped ? parts.slice(0, cut.head).join("") : text;
    const box = (
        <span
            ref={mergeRef(boxRef, ref)}
            className={cx("beyTruncMid", className)}
            data-text={text}
            data-clipped={clipped ? "" : undefined}
            tabIndex={clipped && tooltip && !nested ? 0 : undefined}
            {...props}
        >
            {head}
            {clipped && (
                <>
                    <span className="beyTruncMid__cut">{parts.slice(cut.head, parts.length - cut.tail).join("")}</span>
                    <span className="beyTruncMid__end">{parts.slice(parts.length - cut.tail).join("")}</span>
                </>
            )}
        </span>
    );

    return <Tooltip content={text} kind="label" disabled={!tooltip || !clipped}>{box}</Tooltip>;
}
