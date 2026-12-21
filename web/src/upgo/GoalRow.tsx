import { memo, type CSSProperties, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { MoreGlyph } from "../components/beyond/icon/statusGlyphs";
import Badge from "../components/beyond/primitives/badge";
import Button from "../components/beyond/primitives/button";
import DropdownMenu from "../components/beyond/primitives/dropdownMenu";
import { goalItems, type GoalAction } from "./menus";
import { isOpen, type Goal, type Section } from "./types";
import { PHASE_COLOR } from "./upgoStore";

interface GoalRowProps {
  goal: Goal;
  sections: Section[];
  canUp: boolean;
  canDown: boolean;
  selected: boolean;
  /** Both callbacks take the goal, so one stable function serves every row. */
  onSelect: (id: string, shift: boolean) => void;
  onAction: (goal: Goal, action: GoalAction) => void;
  /** The drag handle, set by a sortable list. */
  grip?: ReactNode;
}

/** One goal on one line: select check, title with its id, then working, phase, size and a menu at the end. */
export const GoalRow = memo(function GoalRow({ goal, sections, canUp, canDown, selected, onSelect, onAction, grip }: GoalRowProps) {
  const { t } = useTranslation();
  const open = isOpen(goal);
  const items = goalItems(t, goal, sections, { up: canUp, down: canDown }, (action) => onAction(goal, action));

  return (
    <div className="upgoGoal" data-status={goal.status} data-working={goal.working || undefined} data-selected={selected || undefined}>
      {grip}
      <Button
        className="upgoGoal__check"
        tone="ghost"
        shape="circle"
        size="sm"
        icon={selected ? "iconify:check-box-outline" : "iconify:check-box-outline-blank"}
        label={t("upgo.select.row", { title: goal.title })}
        aria-pressed={selected}
        tooltip={false}
        onClick={(e) => onSelect(goal.id, e.shiftKey)}
      />
      <div className="upgoGoal__main">
        <p className="upgoGoal__line">
          <button type="button" className="upgoGoal__title" title={goal.title} onClick={() => onAction(goal, { kind: "view" })}>
            {goal.title}
          </button>
          <span className="upgoMono upgoGoal__id" title={goal.id}>
            {goal.id}
          </span>
        </p>
        {!open && goal.note && <p className="upgoGoal__note">{goal.note}</p>}
      </div>
      <span className="upgoGoal__tags">
        {goal.working && (
          <Badge size="sm" tone="accent" dot>
            {t("upgo.goal.working")}
          </Badge>
        )}
        <Badge
          size="sm"
          dot={goal.status !== "dropped"}
          className="upgoPhaseBadge"
          style={{ "--upgo-phase": PHASE_COLOR[open ? goal.phase : "done"] } as CSSProperties}
        >
          {t(open ? `upgo.phase.${goal.phase}` : `upgo.status.${goal.status}`)}
        </Badge>
        {goal.status === "partial" && <Badge size="sm">{t("upgo.status.partial")}</Badge>}
        {goal.size && (
          <Badge size="sm" className="upgoGoal__size" title={t(`upgo.size.${goal.size}`)}>
            {goal.size}
          </Badge>
        )}
        {!!goal.scope?.length && (
          <Badge size="sm" className="upgoGoal__scope" title={t("upgo.goal.scope", { scope: goal.scope.join(", ") })}>
            {goal.scope.join(", ")}
          </Badge>
        )}
      </span>
      <DropdownMenu items={items} label={t("upgo.goal.actions", { title: goal.title })}>
        <Button className="upgoGoal__more" tone="ghost" shape="circle" size="sm" icon={<MoreGlyph />} label={t("upgo.goal.actions", { title: goal.title })} tooltip={false} />
      </DropdownMenu>
    </div>
  );
});
