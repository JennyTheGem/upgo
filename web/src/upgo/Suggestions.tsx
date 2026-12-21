import { memo, useCallback, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";

import { MoreGlyph, PlusGlyph } from "../components/beyond/icon/statusGlyphs";
import Button from "../components/beyond/primitives/button";
import { SWITCHER_LOOK } from "../components/beyond/primitives/button/groupContext";
import Dialog from "../components/beyond/primitives/dialog";
import DropdownMenu, { MenuChevron, type MenuEntry } from "../components/beyond/primitives/dropdownMenu";
import EmptyState from "../components/beyond/primitives/emptyState";
import Field from "../components/beyond/primitives/field";
import Input from "../components/beyond/primitives/input";
import Select from "../components/beyond/primitives/select";
import Textarea from "../components/beyond/primitives/textarea";
import { toast } from "../components/beyond/primitives/toast/toastQueue";
import type { Status as LoadStatus } from "../components/beyond/state/status";
import { isUpgoRef } from "../../../src/core/api.ts";
import { repeats } from "../../../src/core/similar.ts";
import { copyGoals } from "./goalCopy";
import { undoToast } from "./offerUndo";
import { useGoalPanels } from "./panels";
import { ReasonDialog } from "./ReasonDialog";
import { RowMenu } from "./RowMenu";
import { SuggestionDetail } from "./SuggestionDetail";
import { isOpen, PHASES, type Goal, type Op, type Phase, type Project, type Suggestion } from "./types";
import { EditorShell, NO_SIZE, SizeField, type SizeChoice } from "./EditorShell";
import { deleteOp, dropOp, forAgent, groupSuggestions, parseRelated, promoteOps, restoreOf, suggestionEditOp } from "./suggestionOps";
import { SelectionBar } from "./SelectionBar";
import { SUGGESTION_ROW, sectionRows, useFolded } from "./rows";
import { SectionHeadRow, SectionTitle } from "./SectionTitle";
import { useSelection } from "./selection";
import { useUpgo } from "./upgoStore";
import { VirtualRows } from "./VirtualRows";

const MAX_TITLE = 200;
const MAX_TEXT = 2000;
const NONE = "none";
const SORT_KEY = "upgo:suggestion-sort";

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

const readNewest = () => {
  try {
    return localStorage.getItem(SORT_KEY) === "newest";
  } catch {
    return false;
  }
};

type Ask = { kind: "drop" | "delete"; list: Suggestion[] };

type SuggestionAction = { kind: "view" | "edit" | "copy" | "promoteEdit" | "drop" | "delete" } | { kind: "promote"; phase: Phase };

/** The ways to make a goal of a suggestion: straight into a phase, or through the filled-in goal form. */
const promoteItems = (t: TFunction, onPhase: (phase: Phase) => void, onEdit: () => void): MenuEntry[] => [
  ...PHASES.map((p) => ({ id: p, label: t(`upgo.phase.${p}`), onSelect: () => onPhase(p) })),
  { type: "divider", id: "d" },
  { id: "promoteEdit", label: t("upgo.suggestions.promoteEdit"), icon: "iconify:edit-outline", onSelect: onEdit },
];

/** What a suggestion's menu offers, from its button and on right-click. */
const suggestionItems = (t: TFunction, onAction: (action: SuggestionAction) => void): MenuEntry[] => [
  { id: "edit", label: t("upgo.goal.edit"), icon: "iconify:edit-outline", onSelect: () => onAction({ kind: "edit" }) },
  {
    id: "promote",
    label: t("upgo.suggestions.promote"),
    icon: "iconify:arrow-upward",
    items: promoteItems(t, (phase) => onAction({ kind: "promote", phase }), () => onAction({ kind: "promoteEdit" })),
  },
  { id: "copy", label: t("upgo.select.copyForAgent"), icon: "iconify:content-copy", onSelect: () => onAction({ kind: "copy" }) },
  { id: "drop", label: t("upgo.goal.drop"), icon: "iconify:block", onSelect: () => onAction({ kind: "drop" }) },
  { type: "divider", id: "d1" },
  { id: "delete", label: t("upgo.goal.delete"), icon: "iconify:delete-outline", tone: "danger", onSelect: () => onAction({ kind: "delete" }) },
];

/** One suggestion: check, title opens it in full, its facts under it, a menu for the rest. */
const SuggestionRow = memo(function SuggestionRow({
  suggestion: s,
  sections,
  twin,
  selected,
  onSelect,
  onAction,
}: {
  suggestion: Suggestion;
  sections: Project["sections"];
  /** The dropped goal this one repeats. */
  twin?: Goal;
  selected: boolean;
  onSelect: (id: string, shift: boolean) => void;
  onAction: (s: Suggestion, action: SuggestionAction) => void;
}) {
  const { t } = useTranslation();
  const section = sections.find((x) => x.n === s.section);
  const label = t("upgo.suggestions.actions", { title: s.title });
  return (
    <li className="upgoGoal upgoSuggestionRow" data-selected={selected || undefined}>
      <Button
        className="upgoGoal__check"
        tone="ghost"
        shape="circle"
        size="sm"
        icon={selected ? "iconify:check-box-outline" : "iconify:check-box-outline-blank"}
        label={t("upgo.suggestions.select", { title: s.title })}
        aria-pressed={selected}
        tooltip={false}
        onClick={(e) => onSelect(s.id, e.shiftKey)}
      />
      <div className="upgoGoal__main" data-row-key={s.id}>
        <p className="upgoGoal__line">
          <button type="button" className="upgoGoal__title" title={s.title} onClick={() => onAction(s, { kind: "view" })}>
            {s.title}
          </button>
          <span className="upgoMono upgoGoal__id" title={s.id}>
            {s.id}
          </span>
        </p>
        <p className="upgoGoal__meta">
          {twin && (
            <span className="upgoSuggestionTwin" title={twin.note}>
              {t("upgo.suggestions.twinTitle", { title: twin.title })}
            </span>
          )}
          {section && <span>{section.title}</span>}
          {s.size && <span title={t(`upgo.size.${s.size}`)}>{s.size}</span>}
          {s.related?.map((ref) => (
            <span key={ref} className="upgoMono upgoSuggestionRelated" title={t("upgo.suggestions.related")}>
              {ref}
            </span>
          ))}
        </p>
        {s.body && <p className="upgoGoal__note">{s.body}</p>}
      </div>
      <DropdownMenu items={suggestionItems(t, (action) => onAction(s, action))} label={label}>
        <Button className="upgoGoal__more" tone="ghost" shape="circle" size="sm" icon={<MoreGlyph />} label={label} tooltip={false} />
      </DropdownMenu>
    </li>
  );
});

/** Adds or edits one suggestion. Saving waits for the server. */
function SuggestionEditor({ project, suggestion, open, onClose }: { project: Project; suggestion?: Suggestion; open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const run = useUpgo((s) => s.run);
  const [title, setTitle] = useState(suggestion?.title ?? "");
  const [body, setBody] = useState(suggestion?.body ?? "");
  const [section, setSection] = useState(String(suggestion?.section ?? NONE));
  const [size, setSize] = useState<SizeChoice>(suggestion?.size ?? NO_SIZE);
  const [related, setRelated] = useState((suggestion?.related ?? []).join(", "));
  const [missing, setMissing] = useState(false);
  const [badRefs, setBadRefs] = useState<string[]>([]);
  const [status, setStatus] = useState<LoadStatus>("idle");
  const [error, setError] = useState<string | null>(null);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (status === "loading") return;
    const refs = parseRelated(related);
    const next = {
      title: title.trim(),
      body: body.trim(),
      section: section === NONE ? undefined : Number(section),
      size: size === NO_SIZE ? undefined : size,
      related: refs,
    };
    const bad = refs.filter((r) => !isUpgoRef(r));
    setBadRefs(bad);
    if (!next.title) return setMissing(true);
    if (bad.length) return;
    setStatus("loading");
    setError(null);
    try {
      if (!suggestion) await run(project.id, { op: "suggestionAdd", ...next, body: next.body || undefined, related: refs.length ? refs : undefined });
      else {
        const op = suggestionEditOp(suggestion, next);
        if (op) await run(project.id, op);
      }
      setStatus("success");
      onClose();
    } catch (err) {
      setStatus("error");
      setError(t("upgo.editor.failed", { error: message(err) }));
    }
  };

  return (
    <EditorShell
      open={open}
      onClose={onClose}
      title={t(suggestion ? "upgo.suggestions.editTitle" : "upgo.suggestions.newTitle")}
      description={suggestion ? <span className="upgoMono">{suggestion.id}</span> : undefined}
      onSubmit={save}
      status={status}
      error={error}
      submitLabel={t(suggestion ? "upgo.editor.save" : "upgo.suggestions.add")}
    >
      <Field label={t("upgo.editor.title")} required error={missing ? t("upgo.suggestions.titleRequired") : undefined}>
        <Input
          value={title}
          maxLength={MAX_TITLE}
          onChange={(e) => {
            setTitle(e.target.value);
            setMissing(false);
          }}
          autoComplete="off"
        />
      </Field>
      <Field label={t("upgo.editor.body")}>
        <Textarea value={body} autoGrow minRows={3} maxRows={12} maxLength={MAX_TEXT} onChange={(e) => setBody(e.target.value)} />
      </Field>
      <div className="upgoEditor__row">
        <Field label={t("upgo.editor.section")}>
          <Select
            value={section}
            options={[{ value: NONE, label: t("upgo.sections.none") }, ...project.sections.map((s) => ({ value: String(s.n), label: s.title }))]}
            onValueChange={setSection}
          />
        </Field>
        <SizeField value={size} onChange={setSize} />
      </div>
      <Field
        label={t("upgo.suggestions.related")}
        hint={t("upgo.suggestions.relatedHint")}
        error={badRefs.length ? t("upgo.suggestions.relatedInvalid", { refs: badRefs.join(", ") }) : undefined}
      >
        <Input
          value={related}
          maxLength={MAX_TEXT}
          placeholder="project:item"
          onChange={(e) => {
            setRelated(e.target.value);
            setBadRefs([]);
          }}
          autoComplete="off"
          spellCheck={false}
        />
      </Field>
    </EditorShell>
  );
}

/**
 * Runs the steps one at a time, then offers Undo for the suggestions they took away. The first failure stops the
 * rest and is thrown. Undo puts the suggestions back at their old indexes first, then removes the goals the steps
 * made, so a failed undo leaves a duplicate, never a loss.
 */
async function take(projectId: string, steps: { ids: string[]; op: Op }[], made: (g: Goal) => boolean, say: (list: Suggestion[]) => string, t: TFunction) {
  const { run, restoreSuggestions, details } = useUpgo.getState();
  const before = details[projectId]?.project;
  const known = new Set((before?.items ?? []).map((i) => i.id));
  const done: string[] = [];
  let after: Project | undefined;
  let failed: { err: unknown } | undefined;
  for (const { ids, op } of steps) {
    try {
      after = await run(projectId, op);
      done.push(...ids);
    } catch (err) {
      failed = { err };
      break;
    }
  }
  const restore = restoreOf(before?.suggestions ?? [], done);
  // Only goals these steps made: an agent may add others at the same time.
  const titles = new Set(restore.map((r) => r.suggestion.title));
  const goals = (after?.items ?? []).filter((i) => !known.has(i.id) && made(i) && titles.has(i.title)).map((i) => i.id);
  if (restore.length)
    undoToast(t, say(restore.map((r) => r.suggestion)), async () => {
      const { items } = await restoreSuggestions(projectId, restore);
      for (const id of goals) if (items.some((i) => i.id === id)) await run(projectId, { op: "delete", id });
    });
  if (failed) throw failed.err;
}

const discard = (projectId: string, kind: Ask["kind"], ids: string[], reason: string, t: TFunction) =>
  take(
    projectId,
    [{ ids, op: kind === "drop" ? dropOp(ids, reason) : deleteOp(ids) }],
    (g) => g.status === "dropped",
    (list) => t(kind === "drop" ? "upgo.suggestions.droppedToast" : "upgo.suggestions.deletedToast", { count: list.length }),
    t,
  );

/** Drop asks for a reason, delete for a confirm. Both wait for the server. */
function AskDialog({ project, ask, open, onClose, onDone }: { project: Project; ask: Ask | null; open: boolean; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  if (!ask) return null;
  const { list } = ask;
  const count = list.length;
  const ids = list.map((s) => s.id);
  const common = { open, onCancel: onClose, cancelLabel: t("upgo.cancel"), errorLabel: t("upgo.failedShort"), successLabel: "" };
  const finish = () => {
    onDone();
    onClose();
  };
  return ask.kind === "drop" ? (
    <ReasonDialog
      open={open}
      onCancel={onClose}
      title={t("upgo.suggestions.dropTitle", { count })}
      description={count === 1 ? list[0].title : undefined}
      submitLabel={t("upgo.suggestions.dropSubmit", { count })}
      onSubmit={async (reason) => {
        await discard(project.id, "drop", ids, reason, t);
        finish();
      }}
    />
  ) : (
    <Dialog.Confirm
      {...common}
      destructive
      title={t("upgo.suggestions.deleteTitle", { count })}
      description={t("upgo.suggestions.deleteDescription", { count, title: list[0].title })}
      confirmLabel={t("upgo.delete.confirm")}
      onConfirm={async () => {
        await discard(project.id, "delete", ids, "", t);
        finish();
      }}
    />
  );
}

/** The bar while something is selected: adopt into a phase, copy, drop, delete. */
function BulkBar({
  count,
  canAdopt,
  text,
  onClear,
  onAdopt,
  onAdoptEdit,
  onAsk,
}: {
  count: number;
  canAdopt: boolean;
  text: () => string;
  onClear: () => void;
  onAdopt: (phase: Phase) => void;
  /** Through the goal form, one after the other. */
  onAdoptEdit: () => void;
  onAsk: (kind: Ask["kind"]) => void;
}) {
  const { t } = useTranslation();
  const adoptItems = promoteItems(t, onAdopt, onAdoptEdit);
  const more: MenuEntry[] = [
    { id: "drop", label: t("upgo.suggestions.dropSelected"), icon: "iconify:block", onSelect: () => onAsk("drop") },
    { id: "delete", label: t("upgo.suggestions.deleteSelected"), icon: "iconify:delete-outline", tone: "danger", onSelect: () => onAsk("delete") },
  ];
  return (
    <SelectionBar label={t("upgo.suggestions.bulk")} count={count} more={more} onClear={onClear}>
      {(narrow) => (
        <>
          <DropdownMenu items={adoptItems} label={t("upgo.suggestions.adoptSelected")}>
            <Button
              size="sm"
              tone="secondary"
              collapsed={narrow}
              icon="iconify:arrow-upward"
              iconEnd={<MenuChevron />}
              disabled={!canAdopt}
              focusableWhenDisabled
              tooltip={canAdopt || t("upgo.suggestions.needSection")}
            >
              {t("upgo.suggestions.adoptSelected")}
            </Button>
          </DropdownMenu>
          <Button size="sm" tone="secondary" collapsed={narrow} copy={text} successLabel={t("upgo.select.copiedShort")} errorLabel={t("upgo.select.copyFailed")}>
            {t("upgo.select.copyForAgent")}
          </Button>
        </>
      )}
    </SelectionBar>
  );
}

/** The project's suggestions: select, adopt, copy, drop or delete (with undo), grouped by section or newest first. */
export function Suggestions({ project }: { project: Project }) {
  const { t } = useTranslation();
  const { edit: editGoal } = useGoalPanels();
  const baseId = useId();
  const [editor, setEditor] = useState<{ target?: Suggestion; open: boolean; key: number }>({ open: false, key: 0 });
  const [ask, setAsk] = useState<{ ask: Ask | null; open: boolean; key: number }>({ ask: null, open: false, key: 0 });
  const [newest, setNewest] = useState(readNewest);

  const [detail, setDetail] = useState<{ suggestion?: Suggestion; twin?: Goal; open: boolean }>({ open: false });

  const { suggestions, items } = project;
  // Comparing titles is slow and every op brings a new project: keyed on the titles alone.
  const titles = JSON.stringify([suggestions, items.filter((g) => g.status === "dropped")].map((list) => list.map(({ id, title }) => ({ id, title }))));
  const twinIds = useMemo(() => {
    const [mine, dropped] = JSON.parse(titles) as { id: string; title: string }[][];
    return new Map(mine.map((s) => [s.id, dropped.find((g) => repeats(s.title, g))?.id]));
  }, [titles]);
  const twinOf = (s: Suggestion) => {
    const id = twinIds.get(s.id);
    return id === undefined ? undefined : items.find((g) => g.id === id);
  };
  // One that is gone (promoted, deleted) closes its panel, which shows what it had until then.
  const live = suggestions.find((s) => s.id === detail.suggestion?.id);
  if (detail.open && !live) setDetail((d) => ({ ...d, open: false }));
  const reading = live ?? detail.suggestion;
  const closeDetail = () => setDetail((d) => ({ ...d, open: false }));
  const groups = useMemo(() => groupSuggestions(suggestions, project.sections, newest), [suggestions, project.sections, newest]);
  const { folded, toggle: toggleFold } = useFolded(`upgo:folded:suggestions:${project.id}`);
  // Folded groups are out of view, so selection and select-all skip them.
  const order = useMemo(() => groups.flatMap((g) => (folded.includes(g.key) ? [] : g.list.map((s) => s.id))), [groups, folded]);
  const { selected, pick, set, clear } = useSelection(order);
  const chosen = suggestions.filter((s) => selected.has(s.id));
  const allChosen = order.length > 0 && chosen.length === order.length;
  // A suggestion in no section needs one to become a goal.
  const canAdopt = project.sections.length > 0 || chosen.every((s) => s.section !== undefined);

  const openEditor = (target?: Suggestion) => setEditor((e) => ({ target, open: true, key: e.key + 1 }));
  const openAsk = (next: Ask) => setAsk((a) => ({ ask: next, open: true, key: a.key + 1 }));

  const sortBy = (value: string) => {
    setNewest(value === "newest");
    try {
      localStorage.setItem(SORT_KEY, value);
    } catch {
      // Private mode: remembered for this visit only.
    }
  };

  // Promoted rows take the focused menu or bar with them: the next row gets the focus.
  const focusPast = (gone: string[]) => {
    const at = order.indexOf(gone[0]);
    const next = [...order.slice(at + 1), ...order.slice(0, Math.max(at, 0)).reverse()].find((id) => !gone.includes(id));
    return () =>
      requestAnimationFrame(() => {
        if (document.activeElement !== document.body) return;
        const root = document.getElementById(baseId);
        const row = next === undefined ? null : root?.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(next)}"] .upgoGoal__title`);
        (row ?? root?.querySelector<HTMLElement>(".upgoGoals__new"))?.focus({ preventScroll: true });
      });
  };

  const adopt = async (list: Suggestion[], phase: Phase) => {
    const ids = list.map((s) => s.id);
    const refocus = focusPast(ids);
    try {
      await take(
        project.id,
        promoteOps(list, phase, project.sections[0]?.n).map((op, i) => ({ ids: [list[i].id], op })),
        (g) => g.phase === phase && isOpen(g),
        (done) => t("upgo.suggestions.promotedToast", { count: done.length, title: done[0].title, phase: t(`upgo.phase.${phase}`) }),
        t,
      );
      set(ids, false);
    } catch (err) {
      toast.error(t("upgo.failed", { error: message(err) }), { key: "upgo-op" });
    }
    refocus();
  };

  // The goal form per suggestion: saving goes on to the next, cancelling stops.
  const adoptEdit = (ids: string[]) => {
    // Read when its turn comes: one may be edited or gone by then.
    const now = useUpgo.getState().details[project.id]?.project?.suggestions ?? [];
    const [suggestion, ...rest] = ids.flatMap((id) => now.find((s) => s.id === id) ?? []);
    if (suggestion) editGoal({ suggestion, onSaved: () => adoptEdit(rest.map((s) => s.id)) });
  };

  const onAction = (s: Suggestion, action: SuggestionAction) => {
    switch (action.kind) {
      case "view":
        return setDetail({ suggestion: s, twin: twinOf(s), open: true });
      case "edit":
        return openEditor(s);
      case "copy":
        return void copyGoals([s], undefined, t, "upgo.suggestions.copied");
      case "promote":
        return void adopt([s], action.phase);
      case "promoteEdit":
        return adoptEdit([s.id]);
      default:
        return openAsk({ kind: action.kind, list: [s] });
    }
  };

  // Rows are memoized, so their handlers stay the same object and call the newest closures.
  const latest = useRef({ pick, onAction });
  useLayoutEffect(() => {
    latest.current = { pick, onAction };
  });
  const onSelect = useCallback((id: string, shift: boolean) => latest.current.pick(id, shift), []);
  const onRowAction = useCallback((s: Suggestion, action: SuggestionAction) => latest.current.onAction(s, action), []);

  const heading = (g: (typeof groups)[number]) => (g.section ? g.section.title : g.batch ? t(`upgo.suggestions.batch.${g.batch}`) : t("upgo.sections.none"));

  return (
    <div id={baseId} className="upgoGoals">
      <div className="upgoSuggestionTools">
        {suggestions.length > 0 && (
          <Button
            tone="ghost"
            shape="circle"
            size="sm"
            icon={allChosen ? "iconify:check-box-outline" : chosen.length ? "iconify:indeterminate-check-box-outline" : "iconify:check-box-outline-blank"}
            label={t(allChosen ? "upgo.suggestions.selectNone" : "upgo.suggestions.selectAll")}
            aria-pressed={allChosen}
            onClick={() => (allChosen ? clear() : set(order, true))}
          />
        )}
        <Button size="sm" tone="primary" icon={<PlusGlyph />} className="upgoGoals__new" onClick={() => openEditor()}>
          {t("upgo.suggestions.new")}
        </Button>
        {suggestions.length > 0 && (
          <Button.Group type="switcher" {...SWITCHER_LOOK} size="sm" label={t("upgo.suggestions.sort")} value={newest ? "newest" : "section"} onValueChange={sortBy} className="upgoSuggestionSort">
            <Button value="section" tooltip={false}>
              {t("upgo.suggestions.bySection")}
            </Button>
            <Button value="newest" tooltip={false}>
              {t("upgo.suggestions.newest")}
            </Button>
          </Button.Group>
        )}
      </div>

      {suggestions.length ? (
        <RowMenu
          label={t("upgo.rowMenu")}
          items={(key) => {
            const s = suggestions.find((x) => x.id === key);
            return s ? suggestionItems(t, (action) => onAction(s, action)) : [];
          }}
        >
          <VirtualRows
            rows={sectionRows(groups, (g) => g.key, (g) => (folded.includes(g.key) ? [] : g.list), (s) => s.id)}
            motionKey={folded.join(" ")}
            size={SUGGESTION_ROW}
            rowKey={(row) => row.key}
            className="upgoGoals__list upgoGoals__rows"
            renderRow={(row) => {
              const g = row.group;
              if (row.kind === "goal") {
                const s = row.item;
                return (
                  <SuggestionRow
                    suggestion={s}
                    sections={project.sections}
                    twin={twinOf(s)}
                    selected={selected.has(s.id)}
                    onSelect={onSelect}
                    onAction={onRowAction}
                  />
                );
              }
              return (
                <li className="upgoGoals__headRow">
                  <SectionHeadRow onToggle={() => toggleFold(g.key)}>
                    <SectionTitle id={`${baseId}-${g.key}`} n={g.section?.n} name={heading(g)} open={!folded.includes(g.key)} onToggle={() => toggleFold(g.key)} />
                    <span className="upgoSection__count">{t("upgo.suggestions.count", { count: g.list.length })}</span>
                  </SectionHeadRow>
                </li>
              );
            }}
          />
        </RowMenu>
      ) : (
        <EmptyState
          title={t("upgo.suggestions.emptyTitle")}
          description={t("upgo.suggestions.emptyDescription")}
          action={
            <Button tone="secondary" icon={<PlusGlyph />} onClick={() => openEditor()}>
              {t("upgo.suggestions.new")}
            </Button>
          }
        />
      )}

      {chosen.length > 0 && (
        <BulkBar
          count={chosen.length}
          canAdopt={canAdopt}
          text={() => forAgent(chosen)}
          onClear={clear}
          onAdopt={(phase) => void adopt(chosen, phase)}
          onAdoptEdit={() => adoptEdit(chosen.map((s) => s.id))}
          onAsk={(kind) => openAsk({ kind, list: chosen })}
        />
      )}

      <SuggestionDetail
        project={project}
        suggestion={reading}
        twin={live ? twinOf(live) : detail.twin}
        open={detail.open}
        promote={
          reading
            ? promoteItems(
                t,
                (phase) => {
                  closeDetail();
                  void adopt([reading], phase);
                },
                () => {
                  closeDetail();
                  adoptEdit([reading.id]);
                },
              )
            : []
        }
        onClose={closeDetail}
        onEdit={() => {
          closeDetail();
          openEditor(reading);
        }}
      />
      <SuggestionEditor key={`editor-${editor.key}`} project={project} suggestion={editor.target} open={editor.open} onClose={() => setEditor((e) => ({ ...e, open: false }))} />
      <AskDialog key={`ask-${ask.key}`} project={project} ask={ask.ask} open={ask.open} onClose={() => setAsk((a) => ({ ...a, open: false }))} onDone={() => ask.ask && set(ask.ask.list.map((s) => s.id), false)} />
    </div>
  );
}
