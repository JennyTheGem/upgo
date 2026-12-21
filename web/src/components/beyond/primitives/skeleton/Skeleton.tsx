import type { ComponentProps } from "react";

import { cx } from "../../utils";
import "./skeleton.css";

export type SkeletonProps = {
    /** block fills its box, text is one line of type, circle is an avatar. Size any with className or style. */
    shape?: "block" | "text" | "circle";
    /** With shape text: a paragraph of this many lines, the last one shorter. className, style and ref go to the paragraph. */
    lines?: number;
} & ComponentProps<"span">;

/** A loading placeholder. Hidden from screen readers: mark the region it fills `aria-busy`. */
export default function Skeleton({ shape = "block", lines = 1, className, ...rest }: SkeletonProps) {
    // Infinity or NaN would build no array or a huge one.
    const count = Number.isFinite(lines) ? Math.floor(lines) : 1;
    if (shape === "text" && count > 1) {
        return (
            <span aria-hidden="true" className={cx("beySkeletonLines", className)} {...rest}>
                {Array.from({ length: count }, (_, i) => <span key={i} className="beySkeleton beySkeleton--text" />)}
            </span>
        );
    }
    return <span aria-hidden="true" className={cx("beySkeleton", `beySkeleton--${shape}`, className)} {...rest} />;
}
