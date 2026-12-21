import type { UpgoSuggestionRestore } from "../../../src/core/api.ts";
import type { Op, Phase, Section, Size, Suggestion } from "./types";
import { dayTime } from "./upgoStore";

type Edit = Extract<Op, { op: "suggestionEdit" }>;

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** The edit op for what changed, null when nothing did. Emptied body, section, size and related are cleared. */
export function suggestionEditOp(
  s: Suggestion,
  next: { title: string; body: string; section?: number; size?: Size; related?: string[] },
): Edit | null {
  const op: Edit = { op: "suggestionEdit", id: s.id };
  const clear: NonNullable<Edit["clear"]> = [];
  if (next.title !== s.title) op.title = next.title;
  if (next.body !== (s.body ?? "")) {
    if (next.body) op.body = next.body;
    else clear.push("body");
  }
  if (next.section !== s.section) {
    if (next.section !== undefined) op.section = next.section;
    else clear.push("section");
  }
  if (next.size !== s.size) {
    if (next.size) op.size = next.size;
    else clear.push("size");
  }
  const related = next.related ?? [];
  if (!same(related, s.related ?? [])) {
    if (related.length) op.related = related;
    else clear.push("related");
  }
  if (clear.length) op.clear = clear;
  return Object.keys(op).length > 2 ? op : null;
}

/** Refs typed as `project:item`, split on commas and white space. */
export const parseRelated = (text: string) => [...new Set(text.split(/[\s,]+/).filter(Boolean))];

/** The ids from the anchor to `to` in list order, both ends included. Without a usable anchor, just `to`. */
export function rangeIds(order: string[], anchor: string | null, to: string): string[] {
  const a = anchor === null ? -1 : order.indexOf(anchor);
  const b = order.indexOf(to);
  if (b < 0) return [];
  if (a < 0) return [to];
  return order.slice(Math.min(a, b), Math.max(a, b) + 1);
}

/** Titles and bodies for an agent, in upgo's own copy format: `id: title`, the body under it, a blank line between. */
export const forAgent = (list: Suggestion[]) => list.map((s) => (s.body ? `${s.id}: ${s.title}\n${s.body}` : `${s.id}: ${s.title}`)).join("\n\n");

/** Newest day first; on the same day the later added first. */
export const newestFirst = (list: Suggestion[]) => [...list].reverse().sort((a, b) => b.created.localeCompare(a.created));

export const BATCHES = ["today", "yesterday", "week", "month", "older"] as const;
export type Batch = (typeof BATCHES)[number];
const BATCH_DAYS: Record<Batch, number> = { today: 0, yesterday: 1, week: 6, month: 30, older: Infinity };
const DAY = 86_400_000;

const localDay = (ms: number) => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

/** The batch `created` falls in, counted in local calendar days back from `now`. */
export function batchOf(created: string, now = Date.now()): Batch {
  const days = Math.max(0, Math.round((localDay(now) - localDay(dayTime(created))) / DAY));
  return BATCHES.find((b) => days <= BATCH_DAYS[b]) ?? "older";
}

export interface SuggestionGroup {
  key: string;
  /** Set when grouped by section. Suggestions in no known section come last, section unset. */
  section?: Section;
  batch?: Batch;
  list: Suggestion[];
}

/** By section in the project's order, or newest first in recency batches. Empty groups are left out. */
export function groupSuggestions(list: Suggestion[], sections: Section[], newest: boolean, now = Date.now()): SuggestionGroup[] {
  const groups: SuggestionGroup[] = newest
    ? BATCHES.map((batch) => ({ key: batch, batch, list: newestFirst(list).filter((s) => batchOf(s.created, now) === batch) }))
    : [
        ...sections.map((section) => ({ key: `s${section.n}`, section, list: list.filter((s) => s.section === section.n) })),
        { key: "none", list: list.filter((s) => !sections.some((x) => x.n === s.section)) },
      ];
  return groups.filter((g) => g.list.length);
}

/** The picked suggestions with their indexes, for undo. In the order they sit in the file. */
export const restoreOf = (all: Suggestion[], ids: string[]): UpgoSuggestionRestore[] =>
  all.flatMap((suggestion, at) => (ids.includes(suggestion.id) ? [{ at, suggestion }] : []));

export const dropOp = (ids: string[], reason: string): Op => ({ op: "suggestionDrop", ids, reason });
export const deleteOp = (ids: string[]): Op => ({ op: "suggestionDelete", ids });

/** One promote per suggestion. One in no section goes to the fallback. */
export const promoteOps = (list: Suggestion[], phase: Phase, fallbackSection?: number): Op[] =>
  list.map((s) => ({ op: "suggestionPromote", id: s.id, phase, section: s.section === undefined ? fallbackSection : undefined }));
