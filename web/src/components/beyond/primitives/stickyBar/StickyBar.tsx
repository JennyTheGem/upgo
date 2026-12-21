import { useMemo, useRef, type ComponentProps, type CSSProperties, type Ref } from "react";

import { cx, mergeRef } from "../../utils";
import { useScrolledPast } from "./useScrolledPast";
import "./stickyBar.css";

export type StickyBarProps = {
    /** The edge it sticks to. Default "top". */
    edge?: "top" | "bottom";
    /** The element. Defaults to header at the top and footer at the bottom. */
    as?: "header" | "footer" | "div";
    /** Pixels from the edge it sticks at, to sit under another bar. */
    offset?: number;
    /** Pads by the notch and home indicator insets, for a bar on the screen's edge. Default true. */
    safeArea?: boolean;
    ref?: Ref<HTMLElement>;
} & Omit<ComponentProps<"div">, "ref">;

/** A header or footer that sticks to its scroll container and gains a surface once content scrolls under it. */
export default function StickyBar({ edge = "top", as, offset = 0, safeArea = true, className, style, children, ref, ...rest }: StickyBarProps) {
    const own = useRef<HTMLElement>(null);
    const setRef = useMemo(() => mergeRef(own, ref), [ref]);
    const stuck = useScrolledPast(own, edge, offset);
    const Tag = (as ?? (edge === "top" ? "header" : "footer")) as "div";

    return (
        <Tag
            {...rest}
            ref={setRef as Ref<HTMLDivElement>}
            className={cx("beySticky", className)}
            data-edge={edge}
            data-stuck={stuck || undefined}
            data-safe-area={safeArea || undefined}
            style={{ "--bey-sticky-offset": `${offset}px`, ...style } as CSSProperties}
        >
            <span className="beySticky__surface ui-content-container" aria-hidden="true" />
            {children}
        </Tag>
    );
}
