import type { CSSProperties, HTMLAttributes, ReactNode, Ref } from "react";
import { resolveIconSrc } from "./iconRegistry";

export type IconProps = {
    name: string;
    color?: string;
    /** Width and height: a number is px, a string any CSS length such as `"1.25em"`. */
    size?: number | string;
    alt?: string;
    ref?: Ref<HTMLElement>;
} & Omit<HTMLAttributes<HTMLElement>, "color" | "children">;

// Central icon primitive. Renders a registered glyph as an <img> tinted by the
// theme-aware .icon-img (--icon-brightness). Nothing here ever reaches a CDN.
//
// A `color` is painted through the glyph as a mask instead, because the bundled
// SVG is white and an <img> cannot be recolored. Same file, no second request.
export default function Icon({ name, color, size, className = "", alt = "", style, ref, ...rest }: IconProps) {
    const src = resolveIconSrc(name);
    const sized = size === undefined ? style : { width: size, height: size, ...style };
    if (color) {
        return (
            <span
                ref={ref}
                className={`icon-mask ${className}`}
                style={{ "--icon-mask": `url("${src}")`, backgroundColor: color, ...sized } as CSSProperties}
                role={alt ? "img" : undefined}
                aria-label={alt || undefined}
                aria-hidden={alt ? undefined : true}
                {...rest}
            />
        );
    }
    return (
        <img
            ref={ref as Ref<HTMLImageElement>}
            src={src}
            className={`icon-img ${className}`}
            alt={alt}
            style={sized}
            draggable={false}
            {...rest}
        />
    );
}

/** An icon prop: a name resolved through the registry, or any node as is. */
export const renderIcon = (icon: ReactNode) => (typeof icon === "string" ? <Icon name={icon} /> : icon);
