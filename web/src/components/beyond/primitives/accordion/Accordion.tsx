import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ComponentProps, type KeyboardEvent, type ReactNode, type Ref, type RefObject } from "react";

import { animate, ended, motion, motionValue } from "../../animate/motion";
import { useSprings } from "../../animate/springs";
import { ChevronGlyph } from "../../icon/statusGlyphs";
import { cx, mergeRef } from "../../utils";
import "./accordion.css";

type AccordionContextValue = {
    open: string[];
    toggle: (value: string) => void;
    /** False when one item must stay open, so its trigger reads as disabled. */
    canClose: boolean;
    separated: boolean;
    level: HeadingLevel;
    id: (part: "trigger" | "panel", value: string) => string;
    root: RefObject<HTMLDivElement | null>;
};

type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

const AccordionContext = createContext<AccordionContextValue | null>(null);

const list = (v: string | string[] | null | undefined) => (v == null ? [] : Array.isArray(v) ? v : [v]);

type AccordionBase = {
    /** A divided list, or each item on its own card. */
    look?: "plain" | "separated";
    /** The heading level around each trigger, to fit the page outline. */
    level?: HeadingLevel;
    /** Single only: whether the open item closes when its trigger is pressed again. */
    collapsible?: boolean;
    children?: ReactNode;
    className?: string;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "ref" | "defaultValue" | "onChange">;

export type AccordionProps = AccordionBase &
    (
        | { type?: "single"; value?: string | null; defaultValue?: string | null; onValueChange?: (value: string | null) => void }
        | { type: "multiple"; value?: string[]; defaultValue?: string[]; onValueChange?: (value: string[]) => void }
    );

/** Owns which items are open. Controlled with `value`, or uncontrolled from `defaultValue`. */
function Accordion(props: AccordionProps) {
    const { type: _type, value: _value, defaultValue, onValueChange: _onValueChange, look = "plain", level = 3, collapsible = true, className, children, ref, ...rest } = props;
    const multiple = props.type === "multiple";
    const base = useId();
    const root = useRef<HTMLDivElement>(null);
    const [own, setOwn] = useState(() => list(defaultValue));
    const open = props.value !== undefined ? list(props.value) : own;

    const toggle = (v: string) => {
        const isOpen = open.includes(v);
        if (isOpen && !multiple && !collapsible) return;
        const next = isOpen ? open.filter((o) => o !== v) : multiple ? [...open, v] : [v];
        if (props.value === undefined) setOwn(next);
        if (props.type === "multiple") props.onValueChange?.(next);
        else props.onValueChange?.(next[0] ?? null);
    };

    const context: AccordionContextValue = {
        open,
        toggle,
        canClose: multiple || collapsible,
        separated: look === "separated",
        level,
        // An id cannot hold whitespace, aria-controls would read it as two ids.
        id: (part, v) => `${base}${part}-${v.replace(/\s+/g, "-")}`,
        root,
    };

    return (
        <AccordionContext.Provider value={context}>
            <div {...rest} ref={mergeRef(root, ref)} className={cx("beyAccordion", `beyAccordion--${look}`, className)}>
                {children}
            </div>
        </AccordionContext.Provider>
    );
}

export type AccordionItemProps = {
    /** Ties the item to the accordion's open values. */
    value: string;
    /** The trigger's text. Wraps when long. */
    title: ReactNode;
    disabled?: boolean;
    /** The panel's content. Stays mounted while closed, so it keeps its state. */
    children?: ReactNode;
    className?: string;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "ref" | "title">;

// The trigger and the panel are fixed by the pattern (a heading around a button,
// a region named by it), so the item draws both from `title` and its children.
function AccordionItem({ value, title, disabled = false, className, children, ref, ...rest }: AccordionItemProps) {
    const acc = useContext(AccordionContext);
    if (!acc) throw new Error("[Accordion] Accordion.Item must sit inside <Accordion>.");
    const springs = useSprings();
    const open = acc.open.includes(value);
    const panel = useRef<HTMLDivElement>(null);
    const content = useRef<HTMLDivElement>(null);
    const [height] = useState(() => motionValue(0));
    // Only the first render sets `hidden`; after that it is written here, so it waits for the close to finish.
    const [startHidden] = useState(!open);
    const prev = useRef(open);
    const runs = useRef(0);
    const found = useRef(false);
    const Heading = `h${acc.level}` as const;
    const triggerId = acc.id("trigger", value);
    const panelId = acc.id("panel", value);
    const locked = open && !acc.canClose;

    // null is the resting open height: auto, unclipped, so content can grow and focus rings show.
    const size = (v: number | null) => {
        const el = panel.current;
        if (!el) return;
        el.style.height = v === null ? "" : `${v}px`;
        el.style.overflow = v === null ? "" : "hidden";
    };

    useEffect(() => {
        const off = height.on("change", size);
        return () => {
            off();
            height.stop();
        };
    }, [height]);

    useLayoutEffect(() => {
        const el = panel.current;
        const inner = content.current;
        if (!el || !inner) return;
        // Find in page can reveal "until-found", a plain hidden it cannot. A disabled item cannot open, so it stays plain.
        const hide = () => el.setAttribute("hidden", disabled ? "" : "until-found");
        if (prev.current === open) {
            if (!open && !height.isAnimating()) hide();
            return;
        }
        prev.current = open;
        const run = ++runs.current;
        const done = () => {
            if (run !== runs.current) return;
            if (open) return size(null);
            size(0);
            hide();
        };
        // Start from what is on screen, so a reversal mid flight never jumps.
        const from = height.isAnimating() ? height.get() : el.hidden ? 0 : el.getBoundingClientRect().height;
        el.removeAttribute("hidden");

        if (found.current) {
            found.current = false;
            height.stop();
            return size(null);
        }
        if (springs.reduceMotion) {
            height.stop();
            if (open) {
                size(null);
                if (from === 0) inner.style.opacity = "0";
            }
            void ended(animate(inner, { opacity: open ? 1 : 0 }, springs.settle)).then(done);
            return;
        }
        inner.style.opacity = "";
        if (!height.isAnimating()) {
            height.jump(from);
            size(from);
        }
        void ended(animate(height, open ? el.scrollHeight : 0, springs.settle), height).then(done);
    }, [open, height, springs, disabled]);

    // Find in page opens the item at once, so the match it scrolls to is already in view.
    useEffect(() => {
        const el = panel.current;
        if (!el || open || disabled) return;
        const onFound = () => {
            found.current = true;
            size(null);
            acc.toggle(value);
        };
        el.addEventListener("beforematch", onFound);
        return () => el.removeEventListener("beforematch", onFound);
    });

    const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
        const root = acc.root.current;
        if (!root) return;
        const triggers = [...root.querySelectorAll<HTMLButtonElement>(".beyAccordion__trigger")].filter((t) => !t.disabled && t.closest(".beyAccordion") === root);
        const i = triggers.indexOf(e.currentTarget);
        const to = ({ ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: triggers.length - 1 } as Record<string, number>)[e.key];
        if (to === undefined || !triggers.length) return;
        e.preventDefault();
        triggers[(to + triggers.length) % triggers.length].focus();
    };

    return (
        <div {...rest} ref={ref} data-state={open ? "open" : "closed"} className={cx("beyAccordion__item", acc.separated && "ui-content-container", className)}>
            <Heading className="beyAccordion__heading">
                <button
                    type="button"
                    id={triggerId}
                    className={cx("beyAccordion__trigger", "outfit", disabled && "deactive")}
                    aria-expanded={open}
                    aria-controls={panelId}
                    aria-disabled={locked || undefined}
                    disabled={disabled}
                    onClick={() => acc.toggle(value)}
                    onKeyDown={onKeyDown}
                >
                    <span className="beyAccordion__title">{title}</span>
                    <span className="beyAccordion__icon">
                        <motion.span className="beyAccordion__chevron" initial={false} animate={{ rotate: open ? 180 : 0 }} transition={springs.settle}>
                            <ChevronGlyph />
                        </motion.span>
                    </span>
                </button>
            </Heading>
            <div ref={panel} id={panelId} role="region" aria-labelledby={triggerId} hidden={startHidden} className="beyAccordion__panel">
                <div ref={content} className="beyAccordion__content">
                    {children}
                </div>
            </div>
        </div>
    );
}

export default Object.assign(Accordion, { Item: AccordionItem });
export { AccordionItem };
