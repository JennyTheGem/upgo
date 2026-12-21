import type { PointerEvent, ReactNode } from "react";
import { useTranslation } from "react-i18next";

import ContextMenu from "../components/beyond/primitives/contextMenu";
import type { MenuEntry } from "../components/beyond/primitives/dropdownMenu";

/** Right-click (long-press, Shift+F10) on a list's rows opens the row's menu. `items` gets the row's key. */
export function RowMenu({ label, items, children }: { label: string; items: (key: string) => MenuEntry[]; children: ReactNode }) {
  const { t } = useTranslation();
  // Holding the grip drags the row, it opens no menu.
  const onPointerDown = (e: PointerEvent) => {
    if ((e.target as Element).closest("[data-sortable-handle]")) e.preventDefault();
  };
  return (
    <ContextMenu
      items={(target) => {
        const key = target.closest("li")?.querySelector<HTMLElement>("[data-row-key]")?.dataset.rowKey;
        return key === undefined ? [] : items(key);
      }}
      label={label}
      emptyLabel={t("upgo.noActions")}
    >
      <div className="upgoGoals__region" onPointerDown={onPointerDown}>
        {children}
      </div>
    </ContextMenu>
  );
}
