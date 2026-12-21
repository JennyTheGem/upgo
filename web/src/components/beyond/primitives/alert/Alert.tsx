import { useEffect, useRef, useState, type ComponentProps, type ReactNode, type Ref } from "react";

import { AnimatePresence, motion } from "../../animate/motion";
import { useSprings } from "../../animate/springs";
import { renderIcon } from "../../icon/Icon";
import { AlertGlyph, CheckGlyph, CloseGlyph, InfoGlyph, WarningGlyph } from "../../icon/statusGlyphs";
import Button from "../button/Button";
import { FOCUSABLE, cx, mergeRef } from "../../utils";
import "./alert.css";

export type AlertTone = "info" | "success" | "warning" | "danger";

// A glyph as well as a colour, so the tone never rests on colour alone.
const GLYPHS: Record<AlertTone, () => ReactNode> = { info: InfoGlyph, success: CheckGlyph, warning: WarningGlyph, danger: AlertGlyph };

export type AlertProps = {
    /** The glyph, the tint and the edge. */
    tone?: AlertTone;
    /** "inline" is a rounded card in the content, "banner" a full width bar. */
    variant?: "inline" | "banner";
    title?: ReactNode;
    /** Overrides the tone's glyph: an `iconify:` name or any node. false hides it. */
    icon?: ReactNode;
    /** Sits after the text, and drops below it when the row runs out of room. */
    action?: ReactNode;
    /** Shows a close button. Without `open` the alert also closes itself. */
    onDismiss?: () => void;
    /** The close button's accessible name. */
    dismissLabel?: string;
    /** Controlled visibility. Changes collapse or expand it in place. */
    open?: boolean;
    /** Banner at the top of the viewport: pads below the top safe area. */
    atTop?: boolean;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "title" | "ref">;

// Focus inside a closing alert would drop to the page, so it moves to the next thing in reach.
function moveFocusOut(el: HTMLElement) {
    // Unrendered ones (a closed panel, a hidden subtree) refuse focus, which would drop it to the page.
    const others = [...document.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) => !el.contains(n) && !n.closest("[inert]") && n.checkVisibility?.() !== false);
    const next = others.find((n) => el.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING)
        ?? others.findLast((n) => el.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_PRECEDING);
    next?.focus();
}

/** An inline notice or a full width banner, with a tone glyph, an optional action and an optional close button. */
export default function Alert({
    tone = "info",
    variant = "inline",
    title,
    icon,
    action,
    onDismiss,
    dismissLabel = "Dismiss",
    open,
    atTop,
    role,
    className,
    children,
    ref,
    ...rest
}: AlertProps) {
    const springs = useSprings();
    const own = useRef<HTMLDivElement>(null);
    const [closed, setClosed] = useState(false);
    const shown = open ?? !closed;

    useEffect(() => {
        if (!shown && own.current?.contains(document.activeElement)) moveFocusOut(own.current);
    }, [shown]);

    const dismiss = () => {
        if (open === undefined) setClosed(true);
        onDismiss?.();
    };

    const Glyph = GLYPHS[tone];
    const glyph = icon === undefined ? <Glyph /> : icon ? renderIcon(icon) : null;
    // Content keeps its height under reduce motion: it fades, then the space goes at once.
    const collapse = springs.reduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 };
    // Leaving fades quicker than it collapses, so the text is gone before the space closes.
    const leave = springs.reduceMotion ? springs.settle : { ...springs.settle, opacity: springs.exit };

    return (
        <AnimatePresence initial={false}>
            {shown && (
                <motion.div
                    key="alert"
                    className="beyAlertFrame"
                    initial={collapse}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ ...collapse, transition: leave }}
                    transition={springs.settle}
                >
                    <div
                        role={role ?? (tone === "danger" || tone === "warning" ? "alert" : "status")}
                        {...rest}
                        ref={mergeRef(own, ref)}
                        className={cx("beyAlert", "outfit", `beyAlert--${tone}`, `beyAlert--${variant}`, atTop && "beyAlert--atTop", className)}
                    >
                        {glyph && <span className="beyAlert__icon" aria-hidden="true">{glyph}</span>}
                        <div className="beyAlert__content">
                            <div className="beyAlert__body">
                                {title != null && <p className="beyAlert__title">{title}</p>}
                                {children != null && <div className="beyAlert__text">{children}</div>}
                            </div>
                            {action != null && <div className="beyAlert__action">{action}</div>}
                        </div>
                        {onDismiss && (
                            <Button className="beyAlert__close" tone="ghost" shape="circle" size="sm" icon={<CloseGlyph />} label={dismissLabel} tooltip={false} onClick={dismiss} />
                        )}
                    </div>
                </motion.div>
            )}
        </AnimatePresence>
    );
}
