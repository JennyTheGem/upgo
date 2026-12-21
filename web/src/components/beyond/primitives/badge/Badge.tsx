import type { ComponentProps, ReactNode } from "react";

import { renderIcon } from "../../icon/Icon";
import { cx } from "../../utils";
import "./badge.css";

export type BadgeProps = {
    /** Tints the badge. The text carries the meaning, the tone only backs it up. */
    tone?: "neutral" | "accent" | "success" | "warning" | "danger";
    size?: "sm" | "md";
    /** An `iconify:` name or any node, drawn before the text. */
    icon?: ReactNode;
    /** A status dot before the text. `"pulse"` makes it breathe, like a live marker. */
    dot?: boolean | "pulse";
} & ComponentProps<"span">;

/** A small status or count label. Static text, not a control. */
export default function Badge({ tone = "neutral", size = "md", icon, dot, className, children, ...rest }: BadgeProps) {
    return (
        <span className={cx("beyBadge", "outfit", `beyBadge--${tone}`, size === "sm" && "beyBadge--sm", className)} {...rest}>
            {dot && <span className={cx("beyBadge__dot", dot === "pulse" && "beyBadge__dot--pulse")} aria-hidden="true" />}
            {icon != null && <span className="beyBadge__icon" aria-hidden="true">{renderIcon(icon)}</span>}
            {children}
        </span>
    );
}
