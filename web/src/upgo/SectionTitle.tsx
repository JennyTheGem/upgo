import type { MouseEvent, ReactNode } from "react";

import { ChevronGlyph } from "../components/beyond/icon/statusGlyphs";

/** A section heading that folds its section: the whole name is the button, the chevron turns with it. */
export function SectionTitle({ id, n, name, open, onToggle }: { id: string; n?: number; name: ReactNode; open: boolean; onToggle: () => void }) {
  return (
    <h3 id={id} className="upgoSection__title">
      <button type="button" className="upgoSection__fold" aria-expanded={open} onClick={onToggle}>
        <span className="upgoSection__chevron" data-open={open || undefined}>
          <ChevronGlyph />
        </span>
        {n !== undefined && <span className="upgoSection__n">{n}</span>}
        <span className="upgoSection__name">{name}</span>
      </button>
    </h3>
  );
}

/**
 * A section's header row. A click anywhere on it folds the section, except on its own controls
 * (the fold button itself, the menu). Keyboard users fold with the title's button.
 */
export function SectionHeadRow({ onToggle, children }: { onToggle: () => void; children: ReactNode }) {
  const click = (e: MouseEvent<HTMLElement>) => {
    const target = e.target as Element;
    // Clicks from a portal (the open menu) bubble here through React too.
    if (!e.currentTarget.contains(target) || target.closest("button, a, input, [role='menuitem']")) return;
    onToggle();
  };
  return (
    <header className="upgoSection__head" data-folds onClick={click}>
      {children}
    </header>
  );
}
