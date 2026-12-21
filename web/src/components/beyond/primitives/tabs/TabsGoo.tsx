import { useId, useLayoutEffect, useRef, useState } from "react";

import { motion } from "../../animate/motion";
import { useSprings } from "../../animate/springs";

type Place = { x: number; y: number; width: number; height: number };
type Measured = { place: Place; radius: string; vertical: boolean; layer?: { left: number; width: number } };

export type TabsGooProps = { value: string };

// Liquid under the selected tab, two blobs melted by one filter. The head springs to a
// new tab squashed thin and wobbles as it lands, the tail chases it on a looser spring
// and drags a neck between them.
export default function TabsGoo({ value }: TabsGooProps) {
    const springs = useSprings();
    const filter = `beyGoo${useId().replace(/[^\w-]/g, "")}`;
    const layerRef = useRef<HTMLSpanElement>(null);
    const [tab, setTab] = useState<Measured | null>(null);

    // Counts selection changes, so the head remounts its fill and replays the squash.
    const [prev, setPrev] = useState(value);
    const [launches, setLaunches] = useState(0);
    if (prev !== value) {
        setPrev(value);
        setLaunches((n) => n + 1);
    }

    // The row through the layer's own parent: a ref from the row would attach after this runs.
    useLayoutEffect(() => {
        const row = layerRef.current?.parentElement;
        if (!row) return;
        const tabs = () => [...row.querySelectorAll<HTMLElement>("[data-bey-value]")];
        const measure = () => {
            const el = tabs().find((t) => t.dataset.beyValue === value);
            const vertical = row.getAttribute("aria-orientation") === "vertical";
            // A scrolling row: the filter only draws inside the layer, so the layer spans the whole scroll width.
            // Right to left, that width reaches past the row's left edge.
            const wide = !vertical && row.scrollWidth > row.clientWidth;
            const left = wide && getComputedStyle(row).direction === "rtl" ? row.clientWidth - row.scrollWidth : 0;
            // No layout under a hidden ancestor: zeros would fly in from the corner once shown.
            setTab(el?.offsetParent ? {
                place: { x: el.offsetLeft - left, y: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight },
                radius: getComputedStyle(el).borderTopLeftRadius,
                vertical,
                layer: wide ? { left, width: row.scrollWidth } : undefined,
            } : null);
        };
        measure();
        // A tab can change width without the row changing size, so each one is watched.
        const observer = new ResizeObserver(measure);
        for (const node of [row, ...tabs()]) observer.observe(node);
        return () => observer.disconnect();
    }, [value]);

    const squash = launches > 0 && !springs.reduceMotion ? { [tab?.vertical ? "scaleX" : "scaleY"]: 0.55 } : false;

    return (
        <>
            <svg className="beyTabs__gooDefs" width="0" height="0" aria-hidden="true" focusable="false">
                {/* The blobs are solid and only give the shape, the accent fills it at the end.
                    A see-through fill would never pass the threshold and would darken where they overlap. */}
                <filter id={filter}>
                    <feGaussianBlur in="SourceGraphic" stdDeviation="5" result="blur" />
                    {/* Alpha past one half goes solid, so close blobs fuse into one shape. */}
                    <feColorMatrix in="blur" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 18 -9" result="goo" />
                    {/* The crisp blobs on top keep the exact tab corners at rest. */}
                    <feMerge result="shape">
                        <feMergeNode in="goo" />
                        <feMergeNode in="SourceGraphic" />
                    </feMerge>
                    <feFlood className="beyTabs__gooFill" />
                    <feComposite in2="shape" operator="in" />
                </filter>
            </svg>
            <span ref={layerRef} className="beyTabs__goo" style={{ filter: `url(#${filter})`, ...(tab?.layer && { ...tab.layer, right: "auto" }) }} aria-hidden="true">
                {/* Only once measured, so the first paint does not fly in from the corner. */}
                {tab && (
                    <>
                        <motion.span className="beyTabs__blob" style={{ borderRadius: tab.radius }} initial={false} animate={tab.place} transition={springs.goo} />
                        <motion.span className="beyTabs__blob beyTabs__blob--head" style={{ borderRadius: tab.radius }} initial={false} animate={tab.place} transition={springs.switcher}>
                            <motion.span key={launches} className="beyTabs__blobFill" initial={squash} animate={{ scaleX: 1, scaleY: 1 }} transition={springs.pop} />
                        </motion.span>
                    </>
                )}
            </span>
        </>
    );
}
