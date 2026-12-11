import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Mine } from '../types'

import { GLYPHS, HINT_GAP, findMatches, fitHints, litCells, percent, ruleParts, tagWord, truncate, width, wrapText, wrapWords, type Hint } from './beyond'

const PANE = 'upgo-goals'
const FILE = 'goals.json'
const PHASES: Record<string, string> = { now: 'Now', next: 'Next', later: 'Later', wayLater: 'Way later', maybe: 'Maybe' }
const QUIET = new Set(['later', 'wayLater', 'maybe'])
const ACCENT = '#cc1aec'
const OPEN = (status: string) => status !== 'done' && status !== 'dropped'
// How often to look for goals.json changes (ms).
const POLL_MS = 3000
const BAR = 20
const WORK = `[${tagWord('WORK')}]`
const HERE = `[${tagWord('HERE')}]`
const HINTS: Hint[] = [['⇥', 'next goal'], ['↵', 'work on it']]

type Item = {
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
type Goals = { project?: string; items?: Item[]; sections?: Section[] } | null

// Nearest goals.json at or above the session root, as upgo finds it. A shell cd moves cwd, not the root.
async function locate($: EngineInterface): Promise<string> {
  for (let dir = await $.session.root(); ; ) {
    const path = `${dir}/${FILE}`
    if (await $.fs.exists(path)) return path
    const up = dir.replace(/[\\/][^\\/]*$/, '')
    if (!up || up === dir) throw new Error(`no ${FILE}`)
    dir = up
  }
}

async function readGoals($: EngineInterface): Promise<Goals> {
  return JSON.parse(await $.fs.read(await locate($)))
}
// As upgo's isWorking: a mark expires 12 hours after it started, an old `true` one 12 hours after local midnight of its
// `updated` day. An unknown start (NaN) stays.
const expired = (i: Item) => !!i.working && Date.now() - Date.parse(i.working === true ? `${i.updated}T00:00` : i.working) >= 12 * 3_600_000
// A Button without a title is refused and blanks the whole pane.
const itemsOf = (goals: Goals) =>
  (Array.isArray(goals?.items) ? goals.items : []).filter(i => typeof i?.title === 'string').map(i => (expired(i) ? { ...i, working: undefined } : i))
const filesOf = (i: Item) => (Array.isArray(i.pointers?.files) ? i.pointers.files.filter(f => typeof f === 'string') : [])
const prompt = (i: Item) => `Work on upgo goal ${i.id}: ${i.title}`

const expanded = atom({ plugin: 'upgo-goals', key: 'expanded' } as const, [])
const folded = atom({ plugin: 'upgo-goals', key: 'folded' } as const, [])
const toggle = (list: readonly string[], id: string) => (list.includes(id) ? list.filter(x => x !== id) : [...list, id])

const query = atom({ plugin: 'upgo-goals', key: 'query' } as const, '')

/** Every word of the search is in the goal's id, title, body or note. */
const matches = (i: Item, q: string) =>
  q.split(/\s+/).filter(Boolean).every(word => findMatches(`${i.id} ${i.title} ${i.body ?? ''} ${i.note ?? ''}`, word).length > 0)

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
async function syncStatus($: EngineInterface, isOn: boolean) {
  const ids = isOn ? await read($, mine) : []
  const items = ids.length ? await readGoals($).then(itemsOf).catch(() => []) : []
  const titles = items.filter(i => ids.includes(i.id) && OPEN(i.status)).map(i => i.title)
  $.ui.status(titles.length ? `goal: ${titles.join(', ')}` : undefined)
}

// Working on first, then partial, then the file's own order.
const rank = (i: Item, here = false) => (here ? 3 : i.working ? 2 : i.status === 'partial' ? 1 : 0)

export const register: Register = (on, options) => {
  let seen = ''
  const isStatusOn = options.statusLine === true

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'goals', description: 'Show all open upgo goals in a side pane', immediate: true })
    $.clock.every(POLL_MS, async () => {
      const now = await locate($).then(async p => p + (await $.fs.stat(p)).mtimeMs).catch(() => '')
      if (now !== seen) {
        seen = now
        $.ui.invalidate('ui.render')
        await syncStatus($, isStatusOn)
      }
    })
    await syncStatus($, isStatusOn)
    return next(e)
  })

  // This chat's own `upgo start`, `stop`, `done` and `drop`, read from what upgo printed.
  on('tool.call', async ($, e, next) => {
    const ran = await next(e)
    const command = e.tool === 'Bash' || e.tool === 'PowerShell' ? e.command : ''
    const stdout = (ran.result as { stdout?: unknown } | undefined)?.stdout
    if (/\bupgo\b/.test(command) && !ran.isError && typeof stdout === 'string') {
      await update($, mine, ids => track(ids, stdout))
      await syncStatus($, isStatusOn)
    }
    return ran
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'goals' }, async $ => {
    const opened = await $.ui.open({ id: PANE, title: 'Goals' })
    return { text: opened.isPlaced ? 'Goals pane opened.' : `Goals pane waits: ${opened.reason}` }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Input } = $.ui.resolve(e)
    const w = Math.max(12, e.props.bodyColumns || 40)

    // BeyondUI EmptyState: a bold title and what to do next, centred, wrapped between words.
    const empty = (title: string, description: string) => (
      <Box flexDirection="column" alignItems="center" marginTop={1}>
        {wrapWords(title, w).map(r => <Text bold>{r}</Text>)}
        {wrapWords(description, w).map(r => <Text dimColor>{r}</Text>)}
      </Box>
    )

    let goals: Goals
    try {
      goals = await readGoals($)
    } catch {
      return empty('No goals.json here', 'Run `upgo init` to start tracking goals.')
    }
    const all = itemsOf(goals)
    const sections = Array.isArray(goals?.sections) ? goals.sections : []
    // goals.md order: sections as listed, unknown ones last.
    const sectionRank = (i: Item) => {
      const n = sections.findIndex(x => x?.n === i.section)
      return n < 0 ? sections.length : n
    }
    const open = all.filter(i => OPEN(i.status))
    const ids = await read($, mine)
    const here = open.filter(i => ids.includes(i.id))
    const q = (await read($, query)).trim()
    const shown = open.filter(i => matches(i, q))
    const opened = await read($, expanded)
    const shut = await read($, folded)
    // As `upgo next`: the first now goal nobody works on, else the first next one.
    const free = open.filter(i => !i.working && !ids.includes(i.id)).sort((a, b) => sectionRank(a) - sectionRank(b))
    const nextUp = free.find(i => i.phase === 'now') ?? free.find(i => i.phase === 'next')
    const counted = all.filter(i => i.status !== 'dropped')
    const done = counted.length - open.length

    // BeyondUI Meter, no thresholds: an accent bar, the percent, then the count.
    const ratio = counted.length ? done / counted.length : 0
    const after = `  ${done} of ${counted.length} done`
    const bar = Math.max(1, Math.min(BAR, w - width(after) - 5))
    const lit = litCells(ratio, bar)

    // Tags line up at the right edge, labels cut to the room left, as BeyondUI TaskList does.
    const anyWork = shown.some(i => i.working) || shown.some(i => here.includes(i))
    const sizeW = Math.max(0, ...shown.map(i => width(i.size ?? '')))
    const labelW = Math.max(1, w - 4 - (anyWork ? WORK.length + 1 : 0) - (sizeW ? sizeW + 1 : 0))
    // BeyondUI Accordion: a goal with details opens under its row.
    const row = (i: Item, quiet: boolean) => {
      const isHere = here.includes(i)
      const files = filesOf(i)
      const hasMore = !!(i.body || i.note || files.length)
      const isOpen = hasMore && opened.includes(i.id)
      const detail = (text: string) => wrapText(text, w - 4).map(r => <Text dimColor>{r}</Text>)
      return (
        <Box flexDirection="column">
          <Box flexDirection="row">
            {hasMore ? (
              <Button key={`x:${i.id}`} plain dimColor onPress={() => void update($, expanded, list => toggle(list, i.id))}>
                {isOpen ? GLYPHS.treeOpen : GLYPHS.treeClosed}
              </Button>
            ) : (
              <Text> </Text>
            )}
            <Text color={rank(i, isHere) ? ACCENT : undefined} dimColor={!rank(i, isHere)}>
              {' '}{isHere ? GLYPHS.pointer : i.working ? GLYPHS.mark : i.status === 'partial' ? GLYPHS.partial : GLYPHS.pending}{' '}
            </Text>
            <Box flexGrow={1} flexShrink={1}>
              <Button key={i.id} plain dimColor={quiet} onPress={() => void $.prompt.fill({ text: prompt(i), mode: 'insert' })}>
                {truncate(i.title, labelW)}
              </Button>
            </Box>
            {anyWork && (
              <Text bold={isHere} color={ACCENT}>
                {isHere ? ` ${HERE}` : i.working ? ` ${WORK}` : ' '.repeat(WORK.length + 1)}
              </Text>
            )}
            {sizeW > 0 && <Text dimColor> {(i.size ?? '').padStart(sizeW)}</Text>}
          </Box>
          {isOpen && (
            <Box flexDirection="column" marginLeft={4}>
              {i.body && detail(i.body)}
              {i.note && detail(`Note: ${i.note}`)}
              {files.map(f => <Text dimColor>{truncate(f, w - 4)}</Text>)}
            </Box>
          )}
        </Box>
      )
    }
    const hints = e.props.isFocused && e.surface === 'terminal' ? fitHints(HINTS, w) : []

    return (
      <Box flexDirection="column">
        <Text>
          <Text bold color={ACCENT}>{truncate(goals?.project ?? 'Goals', w - 12)}</Text>
          <Text dimColor>  {open.length} open</Text>
        </Text>
        {counted.length > 0 && (
          <Text>
            <Text color={ACCENT}>{GLYPHS.barOn.repeat(lit)}</Text>
            <Text dimColor>{GLYPHS.barOff.repeat(bar - lit)}</Text>
            <Text bold> {percent(ratio)}</Text>
            <Text dimColor>{after}</Text>
          </Text>
        )}
        {here.map(i => (
          <Text>
            <Text dimColor>This chat </Text>
            <Text bold color={ACCENT}>{truncate(i.title, w - 10)}</Text>
          </Text>
        ))}
        {nextUp && (
          <Box flexDirection="row">
            <Text dimColor>Next up </Text>
            <Button key="next" plain onPress={() => void $.prompt.fill({ text: prompt(nextUp), mode: 'insert' })}>
              {truncate(nextUp.title, w - 8)}
            </Button>
          </Box>
        )}
        {open.length > 0 && (
          <Box flexDirection="row" marginTop={1}>
            <Box flexGrow={1} flexShrink={1}>
              <Input
                key="search"
                placeholder="Search goals"
                value={q}
                submitLabel="search"
                onInput={v => void update($, query, () => v)}
                onSubmit={v => void update($, query, () => v)}
              />
            </Box>
            {q && <Button key="clear" plain dimColor onPress={() => void update($, query, () => '')}>clear</Button>}
          </Box>
        )}
        {q && shown.length > 0 && <Text dimColor>{shown.length} of {open.length} match</Text>}
        {open.length === 0 && empty('Nothing open', 'Add a goal with `upgo add`.')}
        {open.length > 0 && shown.length === 0 && empty('No goals match', 'Change the search or clear it.')}
        {Object.entries(PHASES).map(([phase, label]) => {
          const items = shown.filter(i => i.phase === phase)
          const quiet = QUIET.has(phase)
          const [before, head, rest] = ruleParts(`${label} ${items.length}`, w)
          // Sections in goals.md order; a header for each only when there is more than one.
          const groups = [...new Set(items.sort((a, b) => sectionRank(a) - sectionRank(b)).map(i => i.section))]
          return items.length > 0 && (
            <Box flexDirection="column" marginTop={1}>
              <Text>
                <Text dimColor>{before}</Text>
                {head && <Text bold dimColor={quiet} color={phase === 'now' ? ACCENT : undefined}> {head} </Text>}
                <Text dimColor>{rest}</Text>
              </Text>
              {groups.map(n => {
                const id = `${phase}:${n ?? '-'}`
                const rows = items.filter(i => i.section === n).sort((a, b) => rank(b, here.includes(b)) - rank(a, here.includes(a)))
                // A search opens every group, so no match hides.
                const isShut = !q && shut.includes(id)
                const title = sections.find(x => x?.n === n)?.title ?? 'No section'
                return (
                  <Box flexDirection="column">
                    {groups.length > 1 && (
                      <Button key={`s:${id}`} plain dimColor onPress={() => void update($, folded, list => toggle(list, id))}>
                        {truncate(`${isShut ? GLYPHS.treeClosed : GLYPHS.treeOpen} ${title} ${rows.length}`, w)}
                      </Button>
                    )}
                    {!isShut && rows.map(i => row(i, quiet))}
                  </Box>
                )
              })}
            </Box>
          )
        })}
        {hints.length > 0 && (
          // BeyondUI KeyHints: the key dim, the word plain.
          <Box marginTop={1}>
            <Text>
              {hints.map(([k, word], n) => (
                <Text>
                  {n > 0 && HINT_GAP}
                  <Text dimColor>{k}</Text> {word}
                </Text>
              ))}
            </Text>
          </Box>
        )}
      </Box>
    )
  })
}
