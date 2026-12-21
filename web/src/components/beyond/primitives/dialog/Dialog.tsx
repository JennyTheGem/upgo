import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps, type ReactNode, type Ref, type RefObject } from "react";
import { createPortal } from "react-dom";

import { AnimatePresence, motion } from "../../animate/motion";
import { POPOVER_SCALE, useSprings } from "../../animate/springs";
import { renderIcon } from "../../icon/Icon";
import { FRAME_CLASS, PortalTargetContext, usePortalTarget } from "../../overlay/portalTarget";
import type { FocusTarget } from "../../overlay/useFocusTrap";
import { useModal } from "../../overlay/useModal";
import { cx, mergeRef } from "../../utils";
import "./dialog.css";

export type DialogProps = {
    open: boolean;
    /** Escape or a press on the backdrop. Close it from your own buttons too. */
    onClose: () => void;
    /** Names the dialog. */
    title: ReactNode;
    /** Read after the title when the dialog opens. */
    description?: ReactNode;
    /** A tile before the title. An icon name resolved through the registry, or any node. */
    icon?: ReactNode;
    /** "alertdialog" for a question that interrupts, such as confirming a delete. */
    role?: "dialog" | "alertdialog";
    /** False keeps Escape and the backdrop from closing it, for a dialog that must be answered. */
    dismissible?: boolean;
    /** Takes focus on open. Defaults to the first focusable element, else the dialog itself. */
    initialFocus?: RefObject<HTMLElement | null>;
    /** Takes focus back on close: an element, a ref or a function read then. Defaults to the element focused before it opened. */
    restoreFocus?: FocusTarget;
    children?: ReactNode;
    className?: string;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "title" | "role" | "ref" | "children" | "onAnimationStart" | "onDrag" | "onDragStart" | "onDragEnd">;

const noSubscribe = () => () => {};

// Portaled to the body, so no clipping or transformed ancestor can cut it off.
// Everything outside it is inert while it is open; floating children portal
// into its layer instead of the body, so a select list inside it still works.
// Inside an OverlayFrame it portals into the frame instead and is not modal.
function Dialog({
    open,
    onClose,
    title,
    description,
    icon,
    role = "dialog",
    dismissible = true,
    initialFocus,
    restoreFocus,
    children,
    className,
    ref,
    ...rest
}: DialogProps) {
    const springs = useSprings();
    const titleId = useId();
    const descId = useId();
    const layerRef = useRef<HTMLDivElement>(null);
    const cardRef = useRef<HTMLDivElement | null>(null);
    const [layer, setLayer] = useState<HTMLDivElement | null>(null);
    // Kept until the close animation ends, so the portal outlives `open`.
    const [mounted, setMounted] = useState(open);
    if (open && !mounted) setMounted(true);
    // A press that starts inside the card and ends on the backdrop is a drag, not a dismissal.
    const pressedBackdrop = useRef(false);
    // False on the server and while hydrating: a portal there breaks hydration.
    const client = useSyncExternalStore(noSubscribe, () => true, () => false);
    const target = usePortalTarget();
    const frame = target?.closest(`.${FRAME_CLASS}`) ? target : null;

    useModal(open && client && !frame, layerRef, cardRef, { onEscape: dismissible ? onClose : undefined, initialFocus, restoreFocus });

    // Not modal in a frame, but Escape still closes it while focus is in it. On window, so a tooltip or menu inside goes first.
    useEffect(() => {
        if (!open || !frame || !dismissible) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || document.activeElement?.closest(".beyDialog") !== layerRef.current) return;
            e.preventDefault();
            onClose();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [open, frame, dismissible, onClose]);

    const setLayerNode = useCallback((node: HTMLDivElement | null) => {
        layerRef.current = node;
        setLayer(node);
    }, []);

    const setCard = useMemo(() => mergeRef(cardRef, ref), [ref]);

    if (!mounted || !client) return null;

    return createPortal(
        <div ref={setLayerNode} className={open ? "beyDialog" : "beyDialog beyDialog--closing"}>
            <PortalTargetContext.Provider value={layer}>
                <AnimatePresence onExitComplete={() => setMounted(false)}>
                    {open && (
                        <motion.div
                            key="backdrop"
                            className="beyDialog__backdrop"
                            aria-hidden="true"
                            onPointerDown={(e) => { pressedBackdrop.current = e.target === e.currentTarget; }}
                            // Keeps focus in the card when the press does not close it.
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={(e) => {
                                if (dismissible && pressedBackdrop.current && e.target === e.currentTarget) onClose();
                            }}
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            transition={springs.popover}
                        />
                    )}
                    {open && (
                        <motion.div
                            key="card"
                            {...rest}
                            ref={setCard}
                            role={role}
                            aria-modal={frame ? undefined : "true"}
                            aria-labelledby={titleId}
                            aria-describedby={cx(description && descId, rest["aria-describedby"]) || undefined}
                            tabIndex={-1}
                            className={cx("ui-content-container", "beyDialog__card", "outfit", className)}
                            initial={{ opacity: 0, scale: 0.95 }}
                            animate={{ opacity: 1, scale: 1 }}
                            // Leaves faster than it came, and without the overshoot.
                            exit={{ opacity: 0, scale: POPOVER_SCALE, transition: springs.popover }}
                            transition={springs.dialog}
                        >
                            <div className="beyDialog__head">
                                {icon && (
                                    <span className="beyDialog__icon" aria-hidden="true">
                                        {renderIcon(icon)}
                                    </span>
                                )}
                                <div className="beyDialog__heading">
                                    <h2 id={titleId} className="beyDialog__title">{title}</h2>
                                    {description && <p id={descId} className="beyDialog__description">{description}</p>}
                                </div>
                            </div>
                            {children}
                        </motion.div>
                    )}
                </AnimatePresence>
            </PortalTargetContext.Provider>
        </div>,
        frame ?? document.body,
    );
}

export type DialogActionsProps = ComponentProps<"div">;

/** The button row, at the end of the dialog. Buttons share the width on a phone. */
function DialogActions({ className, ...rest }: DialogActionsProps) {
    return <div className={cx("beyDialog__actions", className)} {...rest} />;
}

export default Object.assign(Dialog, { Actions: DialogActions });
export { DialogActions };
