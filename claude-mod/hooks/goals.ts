import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Draft, Mine } from '../types'

import { findMatches, truncate } from './beyond'
import { locate, runUpgo } from './cli'

export const PANE = 'upgo-goals'
export const PHASES: Record<string, string> = { now: 'Now', next: 'Next', later: 'Later', wayLater: 'Way later', maybe: 'Maybe' }
const QUIET = new Set(['later', 'wayLater', 'maybe'])
export const ACCENT = '#cc1aec'
const OPEN = (status: string) => status !== 'done' && status !== 'dropped'

export type Item = {
  id: string
  title: string
  phase: string
  status: string
  working?: true | string
  updated?: string
  size?: string
  body?: string
  note?: string
  section?: number
  pointers?: { files?: string[] }
}
type Section = { n: number; title: string }
type Goals = { project?: string; purpose?: string; items?: Item[]; sections?: Section[] } | null

async function readGoals($: EngineInterface): Promise<Goals> {
  return JSON.parse(await $.fs.read(await locate($)))
}
// As upgo's isWorking: a mark expires 12 hours after it started, an old `true` one 12 hours after local midnight of its
// `updated` day. An unknown start (NaN) stays.
const expired = (i: Item) => !!i.working && Date.now() - Date.parse(i.working === true ? `${i.updated}T00:00` : i.working) >= 12 * 3_600_000
const textOf = (value: unknown) => (typeof value === 'string' && value.trim() ? value : undefined)
/** Open goals that count for the progress: a maybe is no plan yet. */
const planned = (open: Item[]) => open.filter(i => i.phase !== 'maybe').length
/** The list without repeats of a key. */
const unique = <T>(list: T[], key: (x: T) => unknown) => [...new Map(list.toReversed().map(x => [key(x), x])).values()].toReversed()
// The file may be hand-edited, and one refused element (a Button without a title, a key twice) blanks the whole pane.
const itemsOf = (goals: Goals) =>
  unique((Array.isArray(goals?.items) ? goals.items : []).filter(i => textOf(i?.title) && textOf(i.id)), i => i.id).map((i): Item => ({
    ...i,
    working: expired(i) ? undefined : i.working,
    size: textOf(i.size),
    body: textOf(i.body),
    note: textOf(i.note),
    section: typeof i.section === 'number' ? i.section : undefined,
  }))
const sectionsOf = (goals: Goals) =>
  unique((Array.isArray(goals?.sections) ? goals.sections : []).filter(s => typeof s?.n === 'number' && typeof s.title === 'string'), s => s.n)
export const filesOf = (i: Item) => (Array.isArray(i.pointers?.files) ? i.pointers.files.filter(f => typeof f === 'string') : [])
export const prompt = (i: Item) => `Work on upgo goal ${i.id}: ${i.title}`

const expanded = atom({ plugin: 'upgo-goals', key: 'expanded' } as const, [])
const folded = atom({ plugin: 'upgo-goals', key: 'folded' } as const, [])
const toggle = (list: readonly string[], id: string) => (list.includes(id) ? list.filter(x => x !== id) : [...list, id])

const query = atom({ plugin: 'upgo-goals', key: 'query' } as const, '')

/** Every word of the search is in the goal's id, title, body or note. */
const matches = (i: Item, q: string) =>
  q.split(/\s+/).filter(Boolean).every(word => findMatches(`${i.id} ${i.title} ${i.body ?? ''} ${i.note ?? ''}`, word).length > 0)

const draft = atom({ plugin: 'upgo-goals', key: 'draft' } as const, null, { shape: 'draft-1' })
const confirm = atom({ plugin: 'upgo-goals', key: 'confirm' } as const, '')

const mine = atom({ plugin: 'upgo-goals', key: 'mine' } as const, [], { shape: 'mine-1' })

// What upgo prints after a change: "working on <id>", "stopped <id>", "done <id>", "dropped <id>".
const SAID = /(?:^|\s)(working on|stopped|done|dropped) (\S+)\s*$/
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;]*m/g

/** The ids this chat works on after a shell command's output. */
function track(ids: Readonly<Mine>, stdout: string): Mine {
  const out = new Set(ids)
  for (const line of stdout.replace(ANSI, '').split('\n')) {
    const m = SAID.exec(line)
    if (m?.[1] === 'working on') out.add(m[2]!)
    else if (m) out.delete(m[2]!)
  }
  return [...out]
}

/** The setting's status line entry: the goals this chat works on, or none. */
export async function syncStatus($: EngineInterface, isOn: boolean) {
  const ids = isOn ? await read($, mine) : []
  const items = ids.length ? await readGoals($).then(itemsOf).catch(() => []) : []
  const titles = items.filter(i => ids.includes(i.id) && OPEN(i.status)).map(i => i.title)
  $.ui.status(titles.length ? `goal: ${titles.join(', ')}` : undefined)
}

// Working on first, then partial, then the file's own order.
export const rank = (i: Item, here = false) => (here ? 3 : i.working ? 2 : i.status === 'partial' ? 1 : 0)

// How many Next goals stand in while Now is empty, as in the web UI.
const UP_NEXT = 2

type Phase = { phase: string; label: string; quiet: boolean; count: number; groups: { id: string; title: string; rows: Item[]; isShut: boolean }[] }
/** A section with all its phases, as upgo's web UI lists goals. */
export type SectionGroup = { id: string; n: number | undefined; title: string; rows: Item[]; isShut: boolean; open: number; done: number; total: number }
export type View = {
  project: string
  purpose: string
  /** Open goals in Now, or the first Next ones while Now is empty. */
  now: Item[]
  isNowEmpty: boolean
  /** Open goals per phase, search or not. */
  counts: { phase: string; label: string; count: number }[]
  bySection: SectionGroup[]
  sections: Section[]
  openCount: number
  /** The open goals the search keeps. */
  shown: Item[]
  done: number
  /** Done plus open, without open maybes. */
  total: number
  /** What this chat works on. */
  here: Item[]
  nextUp: Item | undefined
  /** The search as typed, and trimmed. */
  query: string
  q: string
  opened: readonly string[]
  phases: Phase[]
  draft: Draft | null
  confirm: string
}

/** All the pane shows, for either layout. Rejects without a goals.json. */
export async function view($: EngineInterface): Promise<View> {
  const goals = await readGoals($)
  const all = itemsOf(goals)
  const sections = sectionsOf(goals)
  // goals.md order: sections as listed, unknown ones last.
  const sectionRank = (i: Item) => {
    const n = sections.findIndex(x => x.n === i.section)
    return n < 0 ? sections.length : n
  }
  const phaseNames = Object.keys(PHASES)
  // An unknown phase has no place to show, so it does not count either.
  const open = all.filter(i => OPEN(i.status) && phaseNames.includes(i.phase))
  const ids = await read($, mine)
  const here = open.filter(i => ids.includes(i.id))
  const typed = await read($, query)
  const q = typed.trim()
  const shown = open.filter(i => matches(i, q))
  const shut = await read($, folded)
  // As `upgo next`: the first now goal nobody works on, else the first next one.
  const free = open.filter(i => !i.working && !ids.includes(i.id)).sort((a, b) => sectionRank(a) - sectionRank(b))
  const done = all.filter(i => i.status === 'done').length

  const phases = Object.entries(PHASES).flatMap(([phase, label]): Phase[] => {
    const items = shown.filter(i => i.phase === phase).sort((a, b) => sectionRank(a) - sectionRank(b))
    if (!items.length) return []
    const groups = [...new Set(items.map(i => i.section))].map(n => {
      const id = `${phase}:${n ?? '-'}`
      return {
        id,
        title: sections.find(x => x.n === n)?.title ?? 'No section',
        rows: items.filter(i => i.section === n).sort((a, b) => rank(b, here.includes(b)) - rank(a, here.includes(a))),
        // A search opens every group, so no match hides.
        isShut: !q && shut.includes(id),
      }
    })
    return [{ phase, label, quiet: QUIET.has(phase), count: items.length, groups }]
  })

  const phaseRank = (i: Item) => phaseNames.indexOf(i.phase)
  const sorted = [...open].sort((a, b) => sectionRank(a) - sectionRank(b))
  const inNow = sorted.filter(i => i.phase === 'now')
  const listed = sorted.filter(i => shown.includes(i))
  const bySection = [...new Set(listed.map(i => i.section))].map((n): SectionGroup => {
    const id = `section:${n ?? '-'}`
    const openHere = open.filter(i => i.section === n)
    const doneHere = all.filter(i => i.section === n && i.status === 'done').length
    return {
      id,
      n,
      title: sections.find(x => x.n === n)?.title ?? 'No section',
      rows: listed.filter(i => i.section === n).sort((a, b) => phaseRank(a) - phaseRank(b) || rank(b, here.includes(b)) - rank(a, here.includes(a))),
      isShut: !q && shut.includes(id),
      open: openHere.length,
      done: doneHere,
      total: doneHere + planned(openHere),
    }
  })

  const d = await read($, draft)
  return {
    project: textOf(goals?.project) ?? 'Goals',
    purpose: textOf(goals?.purpose) ?? '',
    now: inNow.length ? inNow : sorted.filter(i => i.phase === 'next').slice(0, UP_NEXT),
    isNowEmpty: !inNow.length,
    counts: Object.entries(PHASES).map(([phase, label]) => ({ phase, label, count: open.filter(i => i.phase === phase).length })).filter(c => c.count > 0),
    bySection,
    sections,
    openCount: open.length,
    shown,
    done,
    total: done + planned(open),
    here,
    nextUp: free.find(i => i.phase === 'now') ?? free.find(i => i.phase === 'next'),
    query: typed,
    q,
    opened: await read($, expanded),
    phases,
    // The section may be gone since it was picked.
    draft: d && { ...d, section: sections.some(s => s.n === d.section) ? d.section : sections[0]?.n },
    confirm: await read($, confirm),
  }
}

/** Follows what upgo printed: which goals this chat works on now. */
export async function heard($: EngineInterface, isStatusOn: boolean, stdout: string): Promise<void> {
  await update($, mine, ids => track(ids, stdout))
  await syncStatus($, isStatusOn)
}

export type Actions = {
  fill: (text: string) => void
  search: (text: string) => void
  toggleGoal: (id: string) => void
  toggleGroup: (id: string) => void
  run: (command: 'done' | 'stop', id: string) => Promise<void>
  askDone: (id: string) => void
  create: () => void
  edit: (patch: Partial<Draft>) => void
  add: () => Promise<void>
  cancel: () => void
}

/** Runs upgo for a press and redraws. False, with a toast, when upgo refused. */
async function change($: EngineInterface, isStatusOn: boolean, command: string, text: string, flags: string[] = []): Promise<boolean> {
  try {
    await heard($, isStatusOn, await runUpgo($, command, text, flags))
    $.ui.invalidate('ui.render')
    return true
  } catch (error) {
    $.ui.toast(error instanceof Error ? error.message : String(error))
    return false
  }
}

async function addDraft($: EngineInterface, isStatusOn: boolean): Promise<void> {
  const { draft: d } = await view($)
  if (d?.section === undefined) return
  const title = d.title.trim()
  if (!title) return $.ui.toast('Give the goal a title first')
  // Gone before upgo runs, so a second press adds nothing. Back when upgo refuses.
  let isMine = false
  await update($, draft, now => {
    isMine = now !== null
    return null
  })
  if (!isMine) return
  const flags = [`--section=${d.section}`, `--phase=${d.phase}`, ...(d.body ? [`--body=${d.body}`] : [])]
  if (!(await change($, isStatusOn, 'add', title, flags))) await update($, draft, now => (now?.title || now?.body ? now : d))
}

/** What the presses in the app pane do. */
export function actions($: EngineInterface, isStatusOn: boolean): Actions {
  return {
    fill: text => void $.prompt.fill({ text, mode: 'insert' }),
    search: text => void update($, query, () => text),
    toggleGroup: id => void update($, folded, list => toggle(list, id)),
    toggleGoal: id => {
      void update($, confirm, () => '')
      void update($, expanded, list => toggle(list, id))
    },
    askDone: id => void update($, confirm, () => id),
    run: async (command, id) => {
      // Two quick presses both come from the button that asked: the first one takes the question.
      let asked = ''
      await update($, confirm, now => {
        asked = now
        return ''
      })
      if (command === 'done' && asked !== id) return
      await change($, isStatusOn, command, id)
    },
    create: () => void update($, draft, d => d ?? draftOf('')),
    edit: patch => void update($, draft, d => d && { ...d, ...patch }),
    cancel: () => void update($, draft, () => null),
    add: () => addDraft($, isStatusOn),
  }
}

// Longest title taken from a selection.
const TITLE_MAX = 100

/** A goal from selected text: its first line is the title, all of it the body when that line leaves something out. */
function draftOf(text: string): Draft {
  const first = text.split('\n', 1)[0]!.replace(/\s+/g, ' ').trim()
  const title = truncate(first, TITLE_MAX)
  return { title, body: title === text ? '' : text, phase: 'next' }
}

export async function startDraft($: EngineInterface, text: string): Promise<void> {
  await update($, draft, () => draftOf(text))
}
