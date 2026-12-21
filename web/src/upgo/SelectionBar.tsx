import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";

import { CloseGlyph, MoreGlyph } from "../components/beyond/icon/statusGlyphs";
import Button from "../components/beyond/primitives/button";
import DropdownMenu, { type MenuEntry } from "../components/beyond/primitives/dropdownMenu";
import StickyBar from "../components/beyond/primitives/stickyBar";

/** Under this pane width (in rem) the text buttons go icon-only. */
const NARROW_REM = 34;

/** True while the bar's pane is narrower than NARROW_REM. A pane not laid out yet (width 0) counts as wide. */
function useNarrow(ref: RefObject<HTMLElement | null>) {
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const pane = ref.current?.parentElement;
    if (!pane || typeof ResizeObserver === "undefined") return;
    const check = () => {
      const width = pane.clientWidth;
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      if (width > 0) setNarrow(width < NARROW_REM * rem);
    };
    check();
    const observer = new ResizeObserver(check);
    observer.observe(pane);
    return () => observer.disconnect();
  }, [ref]);
  return narrow;
}

/**
 * The bar while rows are selected: how many, the main actions, the rest under More, and Clear.
 * `children` gets `narrow`: pass it as the buttons' `collapsed`, so a narrow pane shows icons with their name as tooltip.
 */
export function SelectionBar({ label, count, more, onClear, children }: { label: string; count: number; more: MenuEntry[]; onClear: () => void; children: (narrow: boolean) => ReactNode }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLElement>(null);
  const narrow = useNarrow(ref);
  return (
    // The pill floats above the safe area on its own, so no safe-area padding.
    <StickyBar ref={ref} edge="bottom" safeArea={false} className="upgoSuggestionBar" aria-label={label}>
      <span className="upgoSuggestionBar__count" role="status">
        {t("upgo.select.count", { count })}
      </span>
      <div className="upgoSuggestionBar__actions">
        {children(narrow)}
        <DropdownMenu items={more} side="top" align="end" label={t("upgo.select.more")}>
          <Button size="sm" tone="ghost" shape="circle" icon={<MoreGlyph />} label={t("upgo.select.more")} />
        </DropdownMenu>
        <Button size="sm" tone="ghost" shape="circle" icon={<CloseGlyph />} label={t("upgo.select.clear")} onClick={onClear} />
      </div>
    </StickyBar>
  );
}
