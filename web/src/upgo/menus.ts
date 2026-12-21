import type { TFunction } from "i18next";

import type { MenuEntry } from "../components/beyond/primitives/dropdownMenu";
import { promptItems } from "./goalCopy";
import { isOpen, PHASES, STATUSES, type Goal, type Phase, type Section, type Status } from "./types";
import type { Prompt } from "./upgoStore";

export type GoalAction =
  | { kind: "edit" | "view" | "done" | "doneNote" | "drop" | "reopen" | "start" | "stop" | "up" | "down" | "delete" }
  | { kind: "phase"; phase: Phase }
  | { kind: "status"; status: Status }
  | { kind: "moveTo"; section: number }
  | { kind: "copy"; prompt?: Prompt };

const copyItems = (t: TFunction, onAction: (action: GoalAction) => void): MenuEntry[] => [
  { id: "copy", label: t("upgo.select.copyForAgent"), icon: "iconify:content-copy", onSelect: () => onAction({ kind: "copy" }) },
  { id: "copyAs", label: t("upgo.select.copyAs"), icon: "iconify:content-copy", items: promptItems(t, (prompt) => onAction({ kind: "copy", prompt })) },
];

/** What a goal's menu offers, from its button and on right-click. */
export function goalItems(t: TFunction, goal: Goal, sections: Section[], can: { up: boolean; down: boolean }, onAction: (action: GoalAction) => void): MenuEntry[] {
  const act = (kind: Exclude<GoalAction["kind"], "moveTo" | "copy" | "phase" | "status">) => () => onAction({ kind });
  const others = sections.filter((s) => s.n !== goal.section);
  return [
    { id: "edit", label: t("upgo.goal.edit"), icon: "iconify:edit-outline", onSelect: act("edit") },
    ...(isOpen(goal)
      ? [
          goal.working
            ? { id: "stop", label: t("upgo.goal.stop"), icon: "iconify:stop-circle-outline", onSelect: act("stop") }
            : { id: "start", label: t("upgo.goal.start"), icon: "iconify:play-circle-outline", onSelect: act("start") },
          { id: "done", label: t("upgo.goal.done"), icon: "iconify:check-circle-outline", onSelect: act("done") },
          { id: "doneNote", label: t("upgo.goal.doneNote"), icon: "iconify:task-alt", onSelect: act("doneNote") },
          { id: "drop", label: t("upgo.goal.drop"), icon: "iconify:block", onSelect: act("drop") },
        ]
      : [{ id: "reopen", label: t("upgo.goal.reopen"), icon: "iconify:undo", onSelect: act("reopen") }]),
    {
      id: "phase",
      label: t("upgo.editor.phase"),
      icon: "iconify:flag-outline",
      items: PHASES.map((p) => ({ id: `p-${p}`, label: t(`upgo.phase.${p}`), checked: goal.phase === p, onSelect: () => onAction({ kind: "phase", phase: p }) })),
    },
    {
      id: "status",
      label: t("upgo.editor.status"),
      icon: "iconify:radio-button-checked",
      items: STATUSES.map((s) => ({ id: `s-${s}`, label: t(`upgo.status.${s}`), checked: goal.status === s, onSelect: () => onAction({ kind: "status", status: s }) })),
    },
    { type: "divider", id: "d1" },
    ...copyItems(t, onAction),
    { type: "divider", id: "d3" },
    { id: "up", label: t("upgo.goal.moveUp"), icon: "iconify:arrow-upward", disabled: !can.up, onSelect: act("up") },
    { id: "down", label: t("upgo.goal.moveDown"), icon: "iconify:arrow-downward", disabled: !can.down, onSelect: act("down") },
    {
      id: "moveTo",
      label: t("upgo.goal.moveTo"),
      icon: "iconify:move-item-outline",
      disabled: !others.length,
      items: others.map((s) => ({ id: `s${s.n}`, label: s.title, onSelect: () => onAction({ kind: "moveTo", section: s.n }) })),
    },
    { type: "divider", id: "d2" },
    { id: "delete", label: t("upgo.goal.delete"), icon: "iconify:delete-outline", tone: "danger", onSelect: act("delete") },
  ];
}

/** An archived goal is read-only: only copying. */
export const archivedItems = copyItems;

export type SectionAction = "add" | "rename" | "up" | "down" | "delete";

/** What a section's menu offers. Only an empty section can be deleted. */
export const sectionItems = (t: TFunction, can: { up: boolean; down: boolean; delete: boolean }, onAction: (action: SectionAction) => void): MenuEntry[] => [
  { id: "add", label: t("upgo.sections.addHere"), icon: "iconify:add", onSelect: () => onAction("add") },
  { id: "rename", label: t("upgo.sections.rename"), icon: "iconify:edit-outline", onSelect: () => onAction("rename") },
  { type: "divider", id: "d1" },
  { id: "up", label: t("upgo.sections.moveUp"), icon: "iconify:arrow-upward", disabled: !can.up, onSelect: () => onAction("up") },
  { id: "down", label: t("upgo.sections.moveDown"), icon: "iconify:arrow-downward", disabled: !can.down, onSelect: () => onAction("down") },
  { type: "divider", id: "d2" },
  {
    id: "delete",
    label: t(can.delete ? "upgo.sections.delete" : "upgo.sections.deleteBlocked"),
    icon: "iconify:delete-outline",
    tone: "danger",
    disabled: !can.delete,
    onSelect: () => onAction("delete"),
  },
];
