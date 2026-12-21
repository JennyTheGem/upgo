import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type PointerEvent, type Ref } from "react";

import { animate, motionValue, type Transition } from "../../animate/motion";
import { heading, velocityOf, type Sample } from "../../animate/release";
import { useSprings } from "../../animate/springs";
import { AlertGlyph } from "../../icon/statusGlyphs";
import { useStatus, type Status } from "../../state/status";
import { cx } from "../../utils";
import { useFieldControl } from "../field/fieldContext";
import "./switch.css";

export type SwitchProps = {
    checked: boolean;
    /** Returning a promise puts the switch in its loading state until it settles. */
    onCheckedChange: (checked: boolean) => void | Promise<unknown>;
    disabled?: boolean;
    /** Marks the value as failing validation. Pair it with visible error text. */
    invalid?: boolean;
    /** Focusable and announced, but the value cannot be changed. */
    readOnly?: boolean;
    /** Names the switch when no Field or adjacent label does. */
    label?: string;
    /** Externally driven status. An async onCheckedChange drives this on its own. */
    status?: Status;
    /** Announced when an async change settles. Set to "" to stay silent. */
    successLabel?: string;
    errorLabel?: string;
    /** How far, in px, the thumb widens while pressed. 0 for none. */
    stretch?: number;
    className?: string;
    ref?: Ref<HTMLButtonElement>;
    // The rest reaches the <button>: id for a <label htmlFor>, aria-describedby for error text.
} & Omit<ComponentProps<"button">, "children" | "onClick" | "type" | "role" | "ref">;

type Drag = { id: number; x0: number; base: number; travel: number; moved: boolean; samples: Sample[] };

// The thumb's travel at rest, in px: a 44px track less the 18px thumb and a 3px inset at each end. Matches switch.css.
const TRAVEL = 20;
// Less pointer travel than this is a tap.
const TAP = 4;

// Controlled: renders from `checked`, so an external change (a preset writing the
// store) moves the switch too. The thumb is never moved optimistically, because a
// setting that failed to save must not look saved: a drag let go toward the other
// side asks for the change and goes home until `checked` follows.
//
// This is the track-and-thumb control. For a button that stays lit when on, use
// Button's `pressed` instead: they are different objects, not one with a flag.
export default function Switch({
    checked,
    onCheckedChange,
    disabled = false,
    invalid: invalidProp,
    readOnly = false,
    label,
    status: statusProp,
    successLabel = "Saved",
    errorLabel = "Could not save",
    stretch = 6,
    className,
    ref,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onLostPointerCapture,
    ...rest
}: SwitchProps) {
    const springs = useSprings();
    const { status, observe } = useStatus(statusProp, { success: successLabel, error: errorLabel });
    const busy = status === "loading";
    const blocked = disabled || busy || readOnly;
    const field = useFieldControl({ id: rest.id, invalid: invalidProp, "aria-describedby": rest["aria-describedby"] });

    // An id alone counts: a <label htmlFor> elsewhere may name it.
    const named = field.id !== undefined || label !== undefined || rest["aria-label"] !== undefined || rest["aria-labelledby"] !== undefined;
    useEffect(() => {
        if (import.meta.env.DEV && !named) console.warn("[Switch] has no `label`, Field or id for a <label>, so it is announced as an unnamed switch.");
    }, [named]);

    const thumb = useRef<HTMLSpanElement>(null);
    // The thumb's place, 0 off and 1 on, and how far it has widened in px.
    const [p] = useState(() => motionValue(checked ? 1 : 0));
    const [wide] = useState(() => motionValue(0));
    const drag = useRef<Drag | null>(null);
    // Set by a drag, so the click it ends with is not taken for a tap.
    const dragged = useRef(false);
    // A drag's release speed, handed to the glide once `checked` follows it.
    const fling = useRef<number | undefined>(undefined);

    useLayoutEffect(() => {
        const el = thumb.current;
        if (!el) return;
        const place = (v: number) => el.style.setProperty("--bey-switch-p", String(Math.round(v * 10000) / 10000));
        const widen = (v: number) => el.style.setProperty("--bey-switch-s", `${Math.round(v * 100) / 100}px`);
        place(p.get());
        widen(wide.get());
        const offP = p.on("change", place);
        const offS = wide.on("change", widen);
        return () => {
            offP();
            offS();
        };
    }, [p, wide]);

    useEffect(() => () => {
        p.stop();
        wide.stop();
    }, [p, wide]);

    // From the live place and speed, so a tap mid glide turns it around without a jump.
    const glide = (to: number, transition: Transition = springs.switcher, velocity?: number) => {
        if (springs.reduceMotion) return p.jump(to);
        if (p.get() === to && !p.isAnimating()) return;
        animate(p, to, velocity === undefined ? transition : { ...transition, velocity });
    };

    // Kept under half the travel, so the thumb always has room to move.
    const give = springs.reduceMotion || !Number.isFinite(stretch) ? 0 : Math.min(TRAVEL / 2, Math.max(0, stretch));

    const press = (on: boolean) => {
        if (springs.reduceMotion) return wide.jump(0);
        animate(wide, on ? give : 0, springs.press);
    };

    // A drag holds the thumb under the pointer; it settles where `checked` says once let go.
    useLayoutEffect(() => {
        if (drag.current) return;
        const v = fling.current;
        fling.current = undefined;
        glide(checked ? 1 : 0, v === undefined ? springs.switcher : springs.release, v);
        // Only a change of checked moves it; a render alone must not.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [checked]);

    const end = (cancel: boolean) => {
        const d = drag.current;
        if (!d) return;
        drag.current = null;
        press(false);
        const el = thumb.current?.parentElement;
        if (el?.hasPointerCapture?.(d.id)) el.releasePointerCapture(d.id);
        if (cancel || !d.moved) return glide(checked ? 1 : 0);
        dragged.current = true;
        // Lands on the side it is heading for, not the side the pointer let go on.
        const v = velocityOf(d.samples) / d.travel;
        const next = heading(p.get(), v) >= 0.5;
        glide(checked ? 1 : 0, springs.release, v);
        if (next === checked || blocked) return;
        fling.current = v;
        observe(onCheckedChange(next));
        // A change that waits on a save must not fling the thumb when it lands later.
        queueMicrotask(() => {
            fling.current = undefined;
        });
    };

    // Disabled mid drag may send no pointerup, which would leave the drag holding the thumb.
    useEffect(() => {
        if (blocked) end(true);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [blocked]);

    const handlePointerDown = (e: PointerEvent<HTMLButtonElement>) => {
        onPointerDown?.(e);
        dragged.current = false;
        if (blocked || e.defaultPrevented || e.button !== 0 || !e.isPrimary || drag.current) return;
        // Caught mid glide: it stays where it is on screen and follows from there.
        p.stop();
        const travel = TRAVEL - give;
        const base = p.get() * travel;
        drag.current = { id: e.pointerId, x0: e.clientX, base, travel, moved: false, samples: [{ x: base, t: e.timeStamp }] };
        try {
            e.currentTarget.setPointerCapture?.(e.pointerId);
        } catch {
            /* the pointer already ended */
        }
        press(true);
    };

    const handlePointerMove = (e: PointerEvent<HTMLButtonElement>) => {
        onPointerMove?.(e);
        const d = drag.current;
        if (!d || e.pointerId !== d.id) return;
        const dx = e.clientX - d.x0;
        if (Math.abs(dx) >= TAP) d.moved = true;
        if (!d.moved) return;
        const x = Math.min(d.travel, Math.max(0, d.base + dx));
        d.samples.push({ x, t: e.timeStamp });
        if (d.samples.length > 8) d.samples.shift();
        // A jump on every move, so the thumb is under the pointer and never trails a spring.
        p.jump(x / d.travel);
    };

    return (
        <button
            aria-label={label}
            {...rest}
            ref={ref}
            id={field.id}
            type="button"
            role="switch"
            aria-checked={checked}
            aria-busy={busy || undefined}
            aria-invalid={field.invalid || undefined}
            aria-describedby={field.describedBy}
            aria-readonly={readOnly || undefined}
            disabled={disabled}
            data-bey-status={status !== "idle" ? status : undefined}
            className={cx(
                "beySwitch",
                checked && "beySwitch--on",
                busy && "beySwitch--busy",
                disabled && "deactive",
                className,
            )}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={(e) => {
                onPointerUp?.(e);
                if (drag.current?.id === e.pointerId) end(false);
            }}
            onPointerCancel={(e) => {
                onPointerCancel?.(e);
                if (drag.current?.id === e.pointerId) end(true);
            }}
            onLostPointerCapture={(e) => {
                onLostPointerCapture?.(e);
                if (drag.current?.id === e.pointerId) end(true);
            }}
            onClick={(e) => {
                // A key press has no detail, so it always toggles.
                const wasDrag = dragged.current && e.detail !== 0;
                dragged.current = false;
                if (wasDrag || blocked) return;
                observe(onCheckedChange(!checked));
            }}
        >
            {/* Success needs no glyph: the thumb moving is the outcome. */}
            <span ref={thumb} className="beySwitch__thumb">
                {busy ? <span className="beySpinner" /> : status === "error" ? <AlertGlyph /> : null}
            </span>
        </button>
    );
}
