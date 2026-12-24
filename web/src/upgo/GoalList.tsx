import { memo, useCallback, useContext, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";

import { MoreGlyph, PlusGlyph, SearchGlyph } from "../components/beyond/icon/statusGlyphs";
import Badge from "../components/beyond/primitives/badge";
import Button from "../components/beyond/primitives/button";
import Dialog from "../components/beyond/primitives/dialog";
import DropdownMenu, { MenuChevron, type MenuEntry } from "../components/beyond/primitives/dropdownMenu";
import EmptyState from "../components/beyond/primitives/emptyState";
import Input from "../components/beyond/primitives/input";
import Icon from "../components/beyond/icon/Icon";
import ProgressBar from "../components/beyond/primitives/progressBar";
import SortableList, { type SortableMove } from "../components/beyond/primitives/sortableList";
import { toast } from "../components/beyond/primitives/toast/toastQueue";
import { useGoalPanels } from "./panels";
import { GoalRow } from "./GoalRow";
import { archivedItems, goalItems, sectionItems, type GoalAction, type SectionAction } from "./menus";
import { offerUndo } from "./offerUndo";
import { ReasonDialog } from "./ReasonDialog";
import { RowMenu } from "./RowMenu";
import { copyGoals, promptItems } from "./goalCopy";
import { SelectionBar } from "./SelectionBar";
import { Traps } from "./Traps";
import { GOAL_ROW, PageScroll, sectionRows, useFoldGlide, useFolded, type SectionRow } from "./rows";
import { SectionHeadRow, SectionTitle } from "./SectionTitle";
import { useSelection } from "./selection";
import type { UndoKind } from "./undo";
import { withArchived } from "../../../src/core/summary.ts";
import { isOpen, PHASES, SIZES, STATUSES, type Goal, type Op, type Phase, type Project, type Section, type Status } from "./types";
import { dayTime, formatForAgent, groupGoals, moveGoal, narrowed, NO_FILTER, patchGoal, progressOf, shows, useUpgo, type GoalFilter, type SectionGroup } from "./upgoStore";

const MAX_TEXT = 2000;
const MAX_QUERY = 200;
// The server's limit for a section name.
const MAX_SECTION = 120;

type Ask =
  | { kind: "drop" | "delete"; goals: Goal[] }
  | { kind: "doneNote"; goal: Goal }
  | { kind: "sectionAdd" }
  | { kind: "sectionRename" | "sectionDelete"; section: Section };

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));
/** Each goal's op, one after the other. A failure does not stop the rest. */
async function each(goals: Goal[], run: (op: Op, optimistic?: (p: Project) => Project) => Promise<unknown>, build: (g: Goal) => { op: Op; optimistic?: (p: Project) => Project }) {
  const ok: Goal[] = [];
  const errors: string[] = [];
  for (const g of goals) {
    const { op, optimistic } = build(g);
    try {
      await run(op, optimistic);
      ok.push(g);
    } catch (err) {
      errors.push(message(err));
    }
  }
  return { ok, errors };
}

const foldKey = (g: SectionGroup) => String(g.n ?? "loose");
const ARCHIVED = "archived";
type ArchivedRowKind = { kind: "archivedHead"; key: string } | { kind: "archived"; key: string; item: Goal };

/** An archived goal: read-only, so no check. Its date is when it closed. */
const ArchivedRow = memo(function ArchivedRow({ goal, onAction }: { goal: Goal; onAction: (goal: Goal, action: GoalAction) => void }) {
  const { t, i18n } = useTranslation();
  const ms = dayTime(goal.updated);
  return (
    <div className="upgoGoal upgoGoal--archived" data-status={goal.status}>
      <span className="upgoGoal__spacer" aria-hidden />
      <div className="upgoGoal__main">
        <p className="upgoGoal__line">
          <button type="button" className="upgoGoal__title" title={goal.title} onClick={() => onAction(goal, { kind: "view" })}>
            {goal.title}
          </button>
          <span className="upgoMono upgoGoal__id" title={goal.id}>
            {goal.id}
          </span>
        </p>
        {goal.note && <p className="upgoGoal__note">{goal.note}</p>}
      </div>
      <span className="upgoGoal__tags">
        <Badge size="sm">{t(`upgo.status.${goal.status}`)}</Badge>
        {!Number.isNaN(ms) && <span className="upgoGoal__date">{new Intl.DateTimeFormat(i18n.resolvedLanguage, { dateStyle: "medium" }).format(ms)}</span>}
      </span>
    </div>
  );
});

const GRIP = (
  <SortableList.Handle className="upgoGoal__grip">
    <Icon name="iconify:drag-indicator" size="1rem" color="currentColor" />
  </SortableList.Handle>
);

const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

/** A filter as a menu of checkboxes that stays open while you pick. The count of picks shows on the button. */
function FilterMenu<T extends string | number>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T[];
  onChange: (value: T[]) => void;
}) {
  const items: MenuEntry[] = options.map((o) => ({
    id: String(o.value),
    label: o.label,
    checked: value.includes(o.value),
    keepOpen: true,
    onSelect: () => onChange(toggle(value, o.value)),
  }));
  return (
    <DropdownMenu items={items} label={label}>
      <Button size="sm" tone="secondary" iconEnd={<MenuChevron />} badge={value.length || undefined} className="upgoGoals__filter" data-on={value.length > 0 || undefined}>
        {label}
      </Button>
    </DropdownMenu>
  );
}

/** A ghost circle that picks every goal in its list: empty, some or all. */
function SelectAll({ total, picked, label, onToggle }: { total: number; picked: number; label: string; onToggle: () => void }) {
  const all = total > 0 && picked === total;
  return (
    <Button
      tone="ghost"
      shape="circle"
      size="sm"
      icon={all ? "iconify:check-box-outline" : picked ? "iconify:indeterminate-check-box-outline" : "iconify:check-box-outline-blank"}
      label={label}
      aria-pressed={all}
      tooltip={false}
      className="upgoGoals__selectAll"
      onClick={onToggle}
    />
  );
}

/** A section's heading: number, title, open count, a done bar, and a menu for adding, renaming, moving and deleting. */
const SectionHead = memo(function SectionHead({
  n,
  title,
  total,
  done,
  left,
  planned,
  index,
  count,
  headingId,
  open,
  onToggle,
  onAction,
}: {
  n: number;
  title: string;
  /** Goals in the section, goals done, goals still open, and done plus open without maybes. */
  total: number;
  done: number;
  left: number;
  planned: number;
  open: boolean;
  index: number;
  count: number;
  headingId: string;
  /** Both take the section, so one stable function serves every heading. */
  onToggle: (key: string) => void;
  onAction: (n: number, action: SectionAction) => void;
}) {
  const { t } = useTranslation();
  const toggle = () => onToggle(String(n));
  const items = sectionItems(t, { up: index > 0, down: index < count - 1, delete: !total }, (action) => onAction(n, action));
  return (
    <SectionHeadRow onToggle={toggle}>
      <SectionTitle id={headingId} n={n} name={title} open={open} onToggle={toggle} />
      <span className="upgoSection__count">{t("upgo.sections.open", { count: left })}</span>
      {planned > 0 && <ProgressBar className="upgoSection__meter" size="sm" value={done} max={planned} aria-label={t("upgo.progress.headline", { done, total: planned })} />}
      <DropdownMenu items={items} label={t("upgo.sections.actions", { title })}>
        <Button tone="ghost" shape="circle" size="sm" icon={<MoreGlyph />} label={t("upgo.sections.actions", { title })} tooltip={false} className="upgoSection__more" />
      </DropdownMenu>
    </SectionHeadRow>
  );
});

/** The project's goals by section with search, filters, folding, drag to reorder and every status action. Traps sit folded on top. */
export function GoalList({ project }: { project: Project }) {
  const { t } = useTranslation();
  const run = useUpgo((s) => s.run);
  const baseId = useId();
  const [filter, setFilter] = useState<GoalFilter>(NO_FILTER);

  // Goals closed here stay in view until the filter changes, so an action never makes its row vanish under the pointer.
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());
  const [ask, setAsk] = useState<{ ask: Ask | null; open: boolean; key: number }>({ ask: null, open: false, key: 0 });

  const groups = useMemo(() => groupGoals(project, (g) => shows(g, filter) || kept.has(g.id)), [project, filter, kept]);
  const filtering = narrowed(filter);
  const { folded, toggle: toggleFold } = useFolded(`upgo:folded:${project.id}`);
  const scopes = useMemo(() => [...new Set(project.items.flatMap((g) => g.scope ?? []))].sort(), [project.items]);
  // Goals in folded sections are out of view, so selection and select-all skip them.
  const everyGoal = useMemo(() => groups.flatMap((g) => (folded.includes(foldKey(g)) ? [] : g.goals)), [groups, folded]);
  const order = useMemo(() => everyGoal.map((g) => g.id), [everyGoal]);
  const { selected, pick, set, clear } = useSelection(order);
  const chosen = everyGoal.filter((g) => selected.has(g.id));
  const shown = everyGoal.length;
  const matching = groups.reduce((n, g) => n + g.goals.length, 0);
  // Archived goals are read-only and show with the closed ones, at the end.
  const archived = useMemo(() => (filter.closed ? (project.archived ?? []).filter((g) => shows(g, filter)) : []), [project.archived, filter]);

  const changeFilter = (patch: Partial<GoalFilter>) => {
    setKept(new Set());
    setFilter((f) => ({ ...f, ...patch }));
  };
  const keep = (ids: string[]) => setKept((k) => new Set([...k, ...ids]));
  const finished = (goals: Goal[]) => {
    keep(goals.map((g) => g.id));
    set(goals.map((g) => g.id), false);
  };
  const { view, edit: openEditor } = useGoalPanels();
  const openAsk = (next: Ask) => setAsk((a) => ({ ask: next, open: true, key: a.key + 1 }));
  const closeAsk = () => setAsk((a) => ({ ...a, open: false }));

  // Quick actions show at once; a failure rolls back and says why.
  const act = (op: Op, optimistic?: (p: Project) => Project) =>
    run(project.id, op, optimistic).then(
      () => true,
      (err) => {
        toast.error(t("upgo.failed", { error: message(err) }), { key: "upgo-op" });
        return false;
      },
    );

  const sendEach = (goals: Goal[], build: (g: Goal) => { op: Op; optimistic?: (p: Project) => Project }) =>
    each(goals, (op, optimistic) => run(project.id, op, optimistic), build);

  // One toast for every failure of a bulk action; what worked is deselected.
  const settle = ({ ok, errors }: Awaited<ReturnType<typeof each>>, total: number) => {
    finished(ok);
    if (errors.length) toast.error(t("upgo.select.failed", { count: errors.length, total, error: errors[0] }), { key: "upgo-op" });
    return ok;
  };

  const undo = (kind: UndoKind, goals: Goal[], items: readonly Goal[]) => offerUndo(t, project.id, kind, goals, items);

  const bulkDone = async () => {
    const list = chosen.filter(isOpen);
    const items = project.items;
    undo("done", settle(await sendEach(list, (g) => ({ op: { op: "done", id: g.id }, optimistic: patchGoal(g.id, { status: "done", working: undefined }) })), list.length), items);
  };
  const bulkStart = async () => {
    const list = chosen.filter((g) => isOpen(g) && !g.working);
    settle(await sendEach(list, (g) => ({ op: { op: "start", id: g.id }, optimistic: patchGoal(g.id, { working: true }) })), list.length);
  };
  const bulkPhase = async (phase: Phase) => {
    const list = chosen.filter((g) => g.phase !== phase);
    const items = project.items;
    undo("phase", settle(await sendEach(list, (g) => ({ op: { op: "edit", id: g.id, phase }, optimistic: patchGoal(g.id, { phase }) })), list.length), items);
  };
  const bulkStatus = async (status: Status) => {
    const list = chosen.filter((g) => g.status !== status);
    const items = project.items;
    const ok = settle(
      await sendEach(list, (g) => ({ op: { op: "edit", id: g.id, status }, optimistic: patchGoal(g.id, status === "planned" || status === "partial" ? { status } : { status, working: undefined }) })),
      list.length,
    );
    undo("status", ok, items);
  };

  // For the dialogs: all failed throws so the dialog shows it, a partial failure toasts.
  const dialogBulk = async (goals: Goal[], build: (g: Goal) => Op, kind: UndoKind) => {
    const items = project.items;
    const result = await sendEach(goals, (g) => ({ op: build(g) }));
    if (!result.ok.length && result.errors.length) throw new Error(result.errors[0]);
    const ok = settle(result, goals.length);
    undo(kind, ok, items);
  };

  const move = (goal: Goal, where: { before?: string; after?: string; section?: number }) =>
    void act({ op: "move", id: goal.id, ...where }, moveGoal(goal.id, where)).then((ok) => ok && undo("move", [goal], project.items));

  const onAction = (goal: Goal, action: GoalAction) => {
    const { id } = goal;
    const siblings = groups.find((g) => g.goals.some((x) => x.id === id))?.goals ?? [];
    const i = siblings.findIndex((x) => x.id === id);
    switch (action.kind) {
      case "edit":
        return openEditor({ goal });
      case "view":
        return void view(project.archived?.includes(goal) ? goal : id);
      case "phase":
        if (action.phase === goal.phase) return;
        keep([id]);
        return void act({ op: "edit", id, phase: action.phase }, patchGoal(id, { phase: action.phase })).then((ok) => ok && undo("phase", [goal], project.items));
      case "status":
        if (action.status === goal.status) return;
        keep([id]);
        return void act({ op: "edit", id, status: action.status }, patchGoal(id, action.status === "planned" || action.status === "partial" ? { status: action.status } : { status: action.status, working: undefined })).then((ok) => ok && undo("status", [goal], project.items));
      case "done":
        keep([id]);
        return void act({ op: "done", id }, patchGoal(id, { status: "done", working: undefined })).then((ok) => ok && undo("done", [goal], project.items));
      case "reopen":
        keep([id]);
        return void act({ op: "reopen", id }, patchGoal(id, { status: "planned" })).then((ok) => ok && undo("reopen", [goal], project.items));
      case "start":
        return void act({ op: "start", id }, patchGoal(id, { working: true }));
      case "stop":
        return void act({ op: "stop", id }, patchGoal(id, { working: undefined }));
      case "up":
        return i > 0 ? move(goal, { before: siblings[i - 1].id }) : undefined;
      case "down":
        return i >= 0 && i < siblings.length - 1 ? move(goal, { after: siblings[i + 1].id }) : undefined;
      case "moveTo":
        return move(goal, { section: action.section });
      case "copy":
        return void copyGoals([goal], action.prompt, t);
      case "doneNote":
        return openAsk({ kind: "doneNote", goal });
      default:
        return openAsk({ kind: action.kind, goals: [goal] });
    }
  };

  // The server places a section before another, or last without one.
  const moveSection = (n: number, up: boolean) => {
    const list = project.sections;
    const i = list.findIndex((s) => s.n === n);
    const before = list[up ? i - 1 : i + 2]?.n;
    void act({ op: "sectionMove", n, before }, (p) => {
      const rest = p.sections.filter((s) => s.n !== n);
      const at = before === undefined ? rest.length : rest.findIndex((s) => s.n === before);
      rest.splice(at, 0, list[i]);
      return { ...p, sections: rest };
    });
  };

  const onSection = (n: number, action: SectionAction) => {
    const section = project.sections.find((s) => s.n === n);
    if (!section) return;
    if (action === "add") openEditor({ section: n });
    else if (action === "rename") openAsk({ kind: "sectionRename", section });
    else if (action === "delete") openAsk({ kind: "sectionDelete", section });
    else moveSection(n, action === "up");
  };

  const named = groups.filter((g): g is SectionGroup & { n: number } => g.n !== null);
  const newGoal = () => openEditor({ section: filter.sections[0] ?? named[0]?.n });

  // One flat list: section headings and archived goals stay put, the other goals drag past them.
  type Row = SectionRow<SectionGroup, Goal> | ArchivedRowKind;
  const rows = useMemo<Row[]>(() => {
    const shownGroups = groups.filter((g) => (filtering ? g.goals.length > 0 : g.n !== null || g.goals.length > 0));
    const archivedRows: ArchivedRowKind[] = archived.length
      ? [{ kind: "archivedHead", key: "archived" }, ...(folded.includes(ARCHIVED) ? [] : archived.map((item, i) => ({ kind: "archived" as const, key: `archived:${i}:${item.id}`, item })))]
      : [];
    return [...sectionRows(shownGroups, foldKey, (g) => (folded.includes(foldKey(g)) ? [] : g.goals), (goal) => goal.id), ...archivedRows];
  }, [groups, filtering, folded, archived]);
  const listRef = useRef<HTMLElement>(null);
  const scrollRef = useContext(PageScroll);
  useFoldGlide(listRef, folded.join(" "));

  // A drop lands after the goal above it, else before the goal below, else at the end of the section whose heading is above.
  const reorder = async (next: Row[], { item, to }: SortableMove<Row>) => {
    if (item.kind !== "goal") throw new Error("not a goal");
    const id = item.item.id;
    const above = next[to - 1];
    const below = next[to + 1];
    const where =
      above?.kind === "goal" ? { after: above.item.id } : below?.kind === "goal" ? { before: below.item.id } : above?.kind === "head" && above.group.n !== null ? { section: above.group.n } : null;
    if (!where || !(await act({ op: "move", id, ...where }, moveGoal(id, where)))) throw new Error("not moved");
    undo("move", [item.item], project.items);
  };

  const rowMenu = (key: string): MenuEntry[] => {
    const row = rows.find((r) => r.key === key);
    if (row?.kind === "goal") return goalItems(t, row.item, project.sections, { up: row.i > 0, down: row.i < row.group.goals.length - 1 }, (action) => onAction(row.item, action));
    if (row?.kind === "archived") return archivedItems(t, (action) => onAction(row.item, action));
    if (row?.kind !== "head" || row.group.n === null) return [];
    const { n } = row.group;
    const at = named.findIndex((g) => g.n === n);
    return sectionItems(t, { up: at > 0, down: at < named.length - 1, delete: !row.group.all.length }, (action) => onSection(n, action));
  };

  // Alt+Up and Alt+Down move the goal that has focus.
  const nudge = (e: KeyboardEvent) => {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
    const li = (e.target as Element).closest("li");
    const key = li?.querySelector<HTMLElement>("[data-row-key]")?.dataset.rowKey;
    const row = rows.find((r) => r.key === key);
    if (row?.kind !== "goal" || li?.hasAttribute("data-lifted")) return;
    e.preventDefault();
    e.stopPropagation();
    // One press, one step: a held key would send moves faster than the server saves them.
    if (e.repeat) return;
    onAction(row.item, { kind: e.key === "ArrowUp" ? "up" : "down" });
    requestAnimationFrame(() => document.activeElement?.closest("li")?.scrollIntoView?.({ block: "nearest" }));
  };

  // Rows and headings are memoized, so what they get must not change per render: these call the newest handlers.
  const latest = useRef({ pick, onAction, toggleFold, onSection });
  useLayoutEffect(() => {
    latest.current = { pick, onAction, toggleFold, onSection };
  });
  const onSelect = useCallback((id: string, shift: boolean) => latest.current.pick(id, shift), []);
  const onRowAction = useCallback((goal: Goal, action: GoalAction) => latest.current.onAction(goal, action), []);
  const onFold = useCallback((key: string) => latest.current.toggleFold(key), []);
  const onSectionAction = useCallback((n: number, action: SectionAction) => latest.current.onSection(n, action), []);

  const renderRow = (row: Row) => {
    if (row.kind === "archivedHead")
      return (
        <div className="upgoGoals__headRow">
          <SectionHeadRow onToggle={() => toggleFold(ARCHIVED)}>
            <SectionTitle id={`${baseId}-archived`} name={t("upgo.archived.title")} open={!folded.includes(ARCHIVED)} onToggle={() => toggleFold(ARCHIVED)} />
            <span className="upgoSection__count">{t("upgo.archived.count", { count: archived.length })}</span>
          </SectionHeadRow>
        </div>
      );
    if (row.kind === "archived") return <ArchivedRow goal={row.item} onAction={onRowAction} />;
    const { group } = row;
    const headingId = `${baseId}-s${group.n ?? "x"}`;
    if (row.kind === "goal")
      return (
        <GoalRow
          goal={row.item}
          sections={project.sections}
          canUp={row.i > 0}
          canDown={row.i < group.goals.length - 1}
          selected={selected.has(row.item.id)}
          onSelect={onSelect}
          onAction={onRowAction}
          grip={GRIP}
        />
      );
    const progress = progressOf(withArchived(group.all, (project.archived ?? []).filter((g) => g.section === group.n)));
    return (
      <div className="upgoGoals__headRow">
        {group.n === null ? (
          <SectionHeadRow onToggle={() => toggleFold(foldKey(group))}>
            <SectionTitle id={headingId} name={t("upgo.sections.none")} open={!folded.includes(foldKey(group))} onToggle={() => toggleFold(foldKey(group))} />
          </SectionHeadRow>
        ) : (
          <SectionHead
            n={group.n}
            title={group.title}
            total={group.all.length}
            done={progress.done}
            left={progress.open}
            planned={progress.total}
            index={named.indexOf(group as SectionGroup & { n: number })}
            count={named.length}
            headingId={headingId}
            open={!folded.includes(foldKey(group))}
            onToggle={onFold}
            onAction={onSectionAction}
          />
        )}
      </div>
    );
  };

  return (
    <div className="upgoGoals">
      <Traps project={project} />

      <div className="upgoGoals__tools">
        <div role="search" className="upgoGoals__search">
          <Input
            icon={<SearchGlyph />}
            label={t("upgo.filter.search")}
            placeholder={t("upgo.filter.searchPlaceholder")}
            clearable
            clearLabel={t("upgo.filter.clearSearch")}
            maxLength={MAX_QUERY}
            value={filter.q}
            onChange={(e) => changeFilter({ q: e.target.value })}
          />
        </div>
        <div className="upgoGoals__adds">
          {shown > 0 && <SelectAll total={shown} picked={chosen.length} label={t("upgo.select.all")} onToggle={() => (chosen.length === shown ? clear() : set(order, true))} />}
          <Button size="sm" tone="secondary" icon={<PlusGlyph />} onClick={() => openAsk({ kind: "sectionAdd" })}>
            {t("upgo.sections.add")}
          </Button>
          <Button size="sm" tone="secondary" icon={<PlusGlyph />} onClick={newGoal}>
            {t("upgo.goal.new")}
          </Button>
        </div>
        <div className="upgoGoals__filters" role="group" aria-label={t("upgo.filter.label")}>
          <FilterMenu
            label={t("upgo.filter.phase")}
            options={PHASES.map((p) => ({ value: p, label: t(`upgo.phase.${p}`) }))}
            value={filter.phases}
            onChange={(phases) => changeFilter({ phases })}
          />
          <FilterMenu
            label={t("upgo.filter.status")}
            options={STATUSES.map((s) => ({ value: s, label: t(`upgo.status.${s}`) }))}
            value={filter.statuses}
            onChange={(statuses) => changeFilter({ statuses })}
          />
          <FilterMenu
            label={t("upgo.filter.section")}
            options={project.sections.map((s) => ({ value: s.n, label: s.title }))}
            value={filter.sections}
            onChange={(sections) => changeFilter({ sections })}
          />
          <FilterMenu
            label={t("upgo.filter.size")}
            options={[...SIZES.map((s) => ({ value: s, label: t(`upgo.size.${s}`) })), { value: "none" as const, label: t("upgo.size.none") }]}
            value={filter.sizes}
            onChange={(sizes) => changeFilter({ sizes })}
          />
          {scopes.length > 0 && (
            <FilterMenu
              label={t("upgo.filter.scope")}
              options={scopes.map((s) => ({ value: s, label: s }))}
              value={filter.scopes}
              onChange={(next) => changeFilter({ scopes: next })}
            />
          )}
          <Button
            size="sm"
            tone="secondary"
            icon={filter.closed ? "iconify:visibility-outline" : "iconify:visibility-off-outline"}
            pressed={filter.closed}
            onPressedChange={(closed) => changeFilter({ closed })}
            className="upgoGoals__filter"
          >
            {t("upgo.filter.closed")}
          </Button>
          {filtering && (
            <Button size="sm" tone="ghost" onClick={() => changeFilter({ ...NO_FILTER, closed: filter.closed })}>
              {t("upgo.filter.clear")}
            </Button>
          )}
        </div>
      </div>

      {!project.items.length && !project.sections.length ? (
        <EmptyState
          title={t("upgo.empty.none.title")}
          description={t("upgo.empty.none.description")}
          action={
            <Button tone="secondary" icon={<PlusGlyph />} onClick={() => openAsk({ kind: "sectionAdd" })}>
              {t("upgo.sections.add")}
            </Button>
          }
        />
      ) : filtering && !matching ? (
        <EmptyState
          title={t("upgo.empty.filtered.title")}
          description={t("upgo.empty.filtered.description")}
          action={
            <Button tone="secondary" onClick={() => changeFilter({ ...NO_FILTER, closed: filter.closed })}>
              {t("upgo.filter.clear")}
            </Button>
          }
        />
      ) : null}

      <RowMenu label={t("upgo.rowMenu")} items={rowMenu}>
        <SortableList
          ref={listRef}
          onKeyDownCapture={nudge}
          as="ul"
          handle
          className="upgoGoals__list upgoGoals__rows"
          style={{ ["--row" as string]: `${GOAL_ROW}px` }}
          items={rows}
          itemKey={(row) => row.key}
          itemLabel={(row) => (row.kind === "goal" || row.kind === "archived" ? row.item.title : "")}
          isDisabled={(row) => row.kind !== "goal"}
          onReorder={reorder}
          scrollRef={scrollRef}
          label={t("upgo.reorder.label")}
          empty={null}
          instructionsLabel={t("upgo.reorder.instructions")}
          liftedLabel={(name, place, total) => t("upgo.reorder.lifted", { name, place, total })}
          movedLabel={(_name, place, total) => t("upgo.reorder.moved", { place, total })}
          droppedLabel={(name, place, total) => t("upgo.reorder.dropped", { name, place, total })}
          cancelledLabel={(name, place, total) => t("upgo.reorder.cancelled", { name, place, total })}
          errorLabel={t("upgo.reorder.failed")}
          renderItem={(row) => <div className="upgoGoals__item" data-row-key={row.key}>{renderRow(row)}</div>}
        />
      </RowMenu>
      {chosen.length > 0 && (
        <GoalBar
          chosen={chosen}
          onClear={clear}
          onAsk={(kind) => openAsk({ kind, goals: chosen.filter(kind === "drop" ? isOpen : () => true) })}
          onStart={() => void bulkStart()}
          onDone={() => void bulkDone()}
          onPhase={(p) => void bulkPhase(p)}
          onStatus={(st) => void bulkStatus(st)}
        />
      )}

      <AskDialog key={`ask-${ask.key}`} project={project} ask={ask.ask} open={ask.open} onClose={closeAsk} onDone={finished} bulk={dialogBulk} />
    </div>
  );
}

/** The bar while goals are selected: copy, set phase or status, start, done, drop, delete. */
function GoalBar({
  chosen,
  onClear,
  onAsk,
  onStart,
  onDone,
  onPhase,
  onStatus,
}: {
  chosen: Goal[];
  onClear: () => void;
  onAsk: (kind: "drop" | "delete") => void;
  onStart: () => void;
  onDone: () => void;
  onPhase: (phase: Phase) => void;
  onStatus: (status: Status) => void;
}) {
  const { t } = useTranslation();
  const open = chosen.filter(isOpen);
  const canStart = open.some((g) => !g.working);
  const more: MenuEntry[] = [
    { id: "start", label: t("upgo.goal.start"), icon: "iconify:play-circle-outline", disabled: !canStart, onSelect: onStart },
    { id: "phase", label: t("upgo.select.setPhase"), icon: "iconify:flag-outline", items: PHASES.map((p) => ({ id: p, label: t(`upgo.phase.${p}`), onSelect: () => onPhase(p) })) },
    { id: "status", label: t("upgo.select.setStatus"), icon: "iconify:radio-button-checked", items: STATUSES.map((s) => ({ id: s, label: t(`upgo.status.${s}`), onSelect: () => onStatus(s) })) },
    { id: "copyAs", label: t("upgo.select.copyAs"), icon: "iconify:content-copy", items: promptItems(t, (p) => void copyGoals(chosen, p, t)) },
    { type: "divider", id: "d" },
    { id: "drop", label: t("upgo.goal.drop"), icon: "iconify:block", disabled: !open.length, onSelect: () => onAsk("drop") },
    { id: "delete", label: t("upgo.goal.delete"), icon: "iconify:delete-outline", tone: "danger", onSelect: () => onAsk("delete") },
  ];
  return (
    <SelectionBar label={t("upgo.select.bar")} count={chosen.length} more={more} onClear={onClear}>
      {(narrow) => (
        <>
          <Button size="sm" tone="secondary" collapsed={narrow} copy={() => formatForAgent(chosen)} successLabel={t("upgo.select.copiedShort")} errorLabel={t("upgo.select.copyFailed")}>
            {t("upgo.select.copyForAgent")}
          </Button>
          <Button size="sm" tone="secondary" collapsed={narrow} icon="iconify:task-alt" disabled={!open.length} onClick={onDone}>
            {t("upgo.goal.done")}
          </Button>
        </>
      )}
    </SelectionBar>
  );
}

/** The one question open at a time: a reason, a note, a name or a delete confirm. Each waits for the server. */
function AskDialog({
  project,
  ask,
  open,
  onClose,
  onDone,
  bulk,
}: {
  project: Project;
  ask: Ask | null;
  open: boolean;
  onClose: () => void;
  onDone: (goals: Goal[]) => void;
  bulk: (goals: Goal[], build: (g: Goal) => Op, kind: UndoKind) => Promise<void>;
}) {
  const { t } = useTranslation();
  const run = useUpgo((s) => s.run);
  if (!ask) return null;
  const submit = (op: Op) => async () => {
    await run(project.id, op);
    onClose();
  };
  const common = { open, onCancel: onClose, cancelLabel: t("upgo.cancel"), errorLabel: t("upgo.failedShort"), successLabel: "" };
  const prompt = { ...common, inputProps: { maxLength: MAX_TEXT } };
  const sectionPrompt = { ...common, inputProps: { maxLength: MAX_SECTION } };

  switch (ask.kind) {
    case "drop": {
      const { goals } = ask;
      const many = goals.length > 1;
      return (
        <ReasonDialog
          open={open}
          onCancel={onClose}
          title={many ? t("upgo.select.dropTitle", { count: goals.length }) : t("upgo.drop.title")}
          description={many ? undefined : goals[0].title}
          submitLabel={many ? t("upgo.select.dropSubmit", { count: goals.length }) : t("upgo.drop.submit")}
          onSubmit={async (reason) => {
            await bulk(goals, (g) => ({ op: "drop", id: g.id, reason }), "drop");
            onClose();
          }}
        />
      );
    }
    case "doneNote":
      return (
        <Dialog.Prompt
          {...prompt}
          title={t("upgo.doneNote.title")}
          description={ask.goal.title}
          label={t("upgo.doneNote.label")}
          submitLabel={t("upgo.doneNote.submit")}
          onSubmit={async (note) => {
            const items = project.items;
            await run(project.id, { op: "done", id: ask.goal.id, note: note.trim() || undefined });
            offerUndo(t, project.id, "done", [ask.goal], items);
            onDone([ask.goal]);
            onClose();
          }}
        />
      );
    case "delete": {
      const { goals } = ask;
      const many = goals.length > 1;
      return (
        <Dialog.Confirm
          {...common}
          destructive
          title={many ? t("upgo.select.deleteTitle", { count: goals.length }) : t("upgo.delete.title")}
          description={many ? t("upgo.select.deleteDescription", { count: goals.length }) : t("upgo.delete.description", { title: goals[0].title })}
          confirmLabel={t("upgo.delete.confirm")}
          onConfirm={async () => {
            await bulk(goals, (g) => ({ op: "delete", id: g.id }), "delete");
            onClose();
          }}
        />
      );
    }
    case "sectionAdd":
      return (
        <Dialog.Prompt
          {...sectionPrompt}
          title={t("upgo.sections.addTitle")}
          label={t("upgo.sections.name")}
          required
          requiredError={t("upgo.sections.nameRequired")}
          submitLabel={t("upgo.sections.addSubmit")}
          onSubmit={(title) => submit({ op: "sectionAdd", title: title.trim() })()}
        />
      );
    case "sectionRename":
      return (
        <Dialog.Prompt
          {...sectionPrompt}
          title={t("upgo.sections.renameTitle")}
          label={t("upgo.sections.name")}
          defaultValue={ask.section.title}
          required
          requiredError={t("upgo.sections.nameRequired")}
          submitLabel={t("upgo.sections.renameSubmit")}
          onSubmit={(title) => submit({ op: "sectionRename", n: ask.section.n, title: title.trim() })()}
        />
      );
    case "sectionDelete":
      return (
        <Dialog.Confirm
          {...common}
          destructive
          title={t("upgo.sections.deleteTitle", { title: ask.section.title })}
          confirmLabel={t("upgo.sections.deleteConfirm")}
          onConfirm={submit({ op: "sectionDelete", n: ask.section.n })}
        />
      );
  }
}
