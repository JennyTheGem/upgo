import type { Elements } from 'claude-code'

import type { Draft } from '../types'

import { PHASES, filesOf, prompt, type Actions, type Item, type SectionGroup, type View } from './goals'

// The pane in the apps, laid out as upgo's web UI (web/src/upgo). The terminal keeps its rows of characters.

// The web UI's colors (web/src/app.css, upgo.css), its oklch values as hex.
const EMBER = '#f46824'
const ON_EMBER = '#110f13'
const DONE = 'text'
const PHASE_COLOR: Record<string, string> = { now: '#d295bd', next: '#7dadd7', later: '#78baac', wayLater: '#9d99c2', maybe: '#7b8189' }
// The Now list's longest, the rest is in the sections below.
const NOW_MAX = 5

type Layout = { isDesktop: boolean; isNarrow: boolean }
type Ui = Pick<Elements['vscode'], 'Box' | 'Text' | 'Button' | 'Input' | 'Select' | 'Progress'>

const progress = ({ Progress }: Ui, v: View) => (
  <Progress label={v.project} value={v.done} max={v.total} valueText={`${v.done} of ${v.total} done`} color={EMBER} />
)

/** The minimized pane: the goal in work and the progress. Clicks may not reach it, so nothing to press. */
export function drawWidget(ui: Ui, v: View) {
  const { Box, Text } = ui
  const now = v.here[0] ?? v.nextUp
  return (
    <Box flexDirection="column" gap="xs">
      {v.draft && <Text color={EMBER}>New goal waiting in the pane</Text>}
      {now ? (
        <Box flexDirection="column">
          <Text size="caption" dimColor>{v.here.length ? 'This chat' : 'Next up'}</Text>
          <Text weight="semibold" maxLines={2}>{now.title}</Text>
        </Box>
      ) : (
        <Text dimColor>{v.openCount ? `${v.openCount} open` : 'Nothing open'}</Text>
      )}
      {v.total > 0 && progress(ui, v)}
    </Box>
  )
}

function drawDraft({ Box, Text, Button, Input, Select }: Ui, v: View, d: Draft, act: Actions) {
  return (
    <Box flexDirection="column" gap="sm">
      <Text weight="semibold">New goal</Text>
      <Input key="draft:title" placeholder="Title" value={d.title} submitLabel="add" onInput={title => act.edit({ title })} onSubmit={() => act.add()} />
      {d.body && <Text dimColor maxLines={4}>{d.body}</Text>}
      {v.sections.length > 0 ? (
        <Box flexDirection="row" flexWrap="wrap" gap="sm">
          <Select
            key="draft:section"
            label="Section"
            options={v.sections.map(s => ({ value: String(s.n), label: s.title }))}
            value={String(d.section ?? v.sections[0]!.n)}
            onSelect={n => act.edit({ section: Number(n) })}
          />
          <Select
            key="draft:phase"
            label="Phase"
            options={Object.entries(PHASES).map(([value, label]) => ({ value, label }))}
            value={d.phase}
            onSelect={phase => act.edit({ phase })}
          />
        </Box>
      ) : (
        <Text dimColor>This project has no section yet. Add one with `upgo section add`.</Text>
      )}
      <Box flexDirection="row" gap="sm">
        {v.sections.length > 0 && <Button key="draft:add" variant="primary" onPress={() => act.add()}>Add goal</Button>}
        <Button key="draft:cancel" onPress={() => act.cancel()}>Cancel</Button>
      </Box>
    </Box>
  )
}

function badge({ Box, Text }: Ui, label: string, dot?: string) {
  return (
    <Box flexDirection="row" flexShrink={0} alignItems="center" gap="xs" paddingX="xs" borderStyle="round" borderColor="promptBorder">
      {dot && <Text size="caption" color={dot}>●</Text>}
      <Text size="caption" weight="semibold">{label}</Text>
    </Box>
  )
}

/** The one loud badge, for goals in work. */
function liveBadge({ Box, Text }: Ui, label: string) {
  return (
    <Box flexShrink={0} paddingX="xs" borderStyle="round" borderColor={EMBER} backgroundColor={EMBER}>
      <Text size="caption" weight="semibold" color={ON_EMBER}>{label}</Text>
    </Box>
  )
}

const stateOf = (v: View, i: Item) => (v.here.includes(i) ? 'This chat' : i.working ? 'In progress' : '')

/** A bar of colored parts over a quiet track, in whole percent. Rounds the edges, not the widths, so a full bar has no gap.
 *  One goal among hundreds still shows as a dot. */
function bar({ Box }: Ui, all: { value: number; color: string }[], total: number) {
  const parts = all.filter(p => p.value > 0)
  const edge = (n: number) => Math.round((parts.slice(0, n).reduce((sum, p) => sum + p.value, 0) / Math.max(total, 1)) * 100)
  return (
    <Box flexDirection="row" width="100%" height={0.3} backgroundColor="promptBorder" overflow="hidden">
      {parts.map((p, n) => <Box width={`${edge(n + 1) - edge(n)}%`} minWidth={0.3} flexShrink={1} height="100%" backgroundColor={p.color} />)}
    </Box>
  )
}

function drawNow(ui: Ui, v: View, act: Actions) {
  const { Box, Text, Button } = ui
  const more = v.now.length - NOW_MAX
  return (
    <Box flexDirection="column" gap="xs">
      <Box flexDirection="row" gap="sm" alignItems="center">
        <Text size="footnote" weight="semibold">{v.isNowEmpty ? 'Nothing in Now. Up next:' : 'Now'}</Text>
        {!v.isNowEmpty && badge(ui, String(v.now.length))}
      </Box>
      {v.now.slice(0, NOW_MAX).map((i, n) => {
        const state = stateOf(v, i)
        return (
          <Box flexDirection="row" gap="sm" alignItems="center">
            <Text dimColor tabular>{n + 1}.</Text>
            <Box flexGrow={1} flexShrink={1} minWidth={0}><Text weight="medium" maxLines={2}>{i.title}</Text></Box>
            {state ? liveBadge(ui, state) : <Button key={`now:${i.id}`} onPress={() => act.fill(prompt(i))}>Work on it</Button>}
          </Box>
        )
      })}
      {more > 0 && <Text size="caption" dimColor>{more} more below</Text>}
    </Box>
  )
}

function drawPhases(ui: Ui, v: View) {
  const { Box, Text } = ui
  const parts = [{ label: 'Done', value: v.done, color: DONE, phase: 'done' }, ...v.counts.map(c => ({ label: c.label, value: c.count, color: PHASE_COLOR[c.phase]!, phase: c.phase }))].filter(p => p.value > 0)
  return (
    <Box flexDirection="column" gap="xs">
      <Box flexDirection="row" justifyContent="space-between" gap="sm">
        <Text size="footnote" weight="medium">Goals by phase</Text>
        <Text size="footnote" dimColor tabular>{Math.round((v.done / v.total) * 100)}% done, {v.total - v.done} open</Text>
      </Box>
      {bar(ui, parts.filter(p => p.phase !== 'maybe'), v.total)}
      <Box flexDirection="row" flexWrap="wrap" columnGap="md" rowGap="xs">
        {parts.map(p => (
          <Text size="caption">
            <Text color={p.color}>●</Text> {p.label} <Text dimColor tabular>{p.value}</Text>
          </Text>
        ))}
      </Box>
    </Box>
  )
}

function drawGoal(ui: Ui, v: View, i: Item, at: Layout, act: Actions) {
  const { Box, Text, Button } = ui
  const isOpen = v.opened.includes(i.id)
  const state = stateOf(v, i)
  const files = filesOf(i)
  const phase = PHASES[i.phase]!
  const id = <Text size="caption" mono dimColor wrap="truncate-end">{i.id}</Text>
  const tags = (
    <Box flexDirection="row" flexShrink={0} gap="xs" alignItems="center">
      {state && liveBadge(ui, state)}
      {badge(ui, phase, PHASE_COLOR[i.phase])}
      {i.status === 'partial' && badge(ui, 'Partial')}
      {i.size && badge(ui, i.size)}
    </Box>
  )
  return (
    <Box flexDirection="column">
      {at.isDesktop && <Box width="100%" height={0.05} backgroundColor="promptBorder" />}
      <Button key={i.id} plain label={[i.title, state, phase, i.status === 'partial' && 'partial', i.size && `size ${i.size}`].filter(Boolean).join(', ')} onPress={() => act.toggleGoal(i.id)}>
        <Box flexDirection={at.isNarrow ? 'column' : 'row'} width="100%" gap={at.isNarrow ? 'xs' : 'sm'} paddingY="sm">
          <Box flexShrink={1} minWidth={0}><Text weight="semibold" wrap={isOpen ? 'wrap' : 'truncate-end'}>{i.title}</Text></Box>
          {at.isNarrow ? (
            <Box flexDirection="row" gap="sm" alignItems="center">
              {tags}
              <Box flexGrow={1} flexShrink={1} minWidth={0}>{id}</Box>
            </Box>
          ) : (
            // The id gives way before the title does.
            <Box flexGrow={1} flexShrink={1000} minWidth={0}>{id}</Box>
          )}
          {!at.isNarrow && tags}
        </Box>
      </Button>
      {isOpen && (
        <Box flexDirection="column" gap="sm" paddingBottom="md">
          {i.body && <Text>{i.body}</Text>}
          {i.note && (
            <Box flexDirection="column">
              <Text size="footnote" weight="semibold">Note</Text>
              <Text dimColor>{i.note}</Text>
            </Box>
          )}
          {files.length > 0 && (
            <Box flexDirection="column">
              <Text size="footnote" weight="semibold">Files</Text>
              {files.map(f => <Text size="caption" mono dimColor>{f}</Text>)}
            </Box>
          )}
          <Box flexDirection="row" flexWrap="wrap" gap="sm">
            <Button key={`do:work:${i.id}`} variant="primary" onPress={() => act.fill(prompt(i))}>Work on it</Button>
            <Button key={`do:done:${i.id}`} onPress={() => (v.confirm === i.id ? act.run('done', i.id) : act.askDone(i.id))}>
              {v.confirm === i.id ? 'Press again to finish' : 'Done'}
            </Button>
            {state && <Button key={`do:stop:${i.id}`} onPress={() => act.run('stop', i.id)}>Stop</Button>}
          </Box>
        </Box>
      )}
    </Box>
  )
}

function drawSection(ui: Ui, v: View, g: SectionGroup, at: Layout, act: Actions) {
  const { Box, Text, Button } = ui
  return (
    <Box flexDirection="column">
      <Button key={`s:${g.id}`} plain label={`${g.title}, ${g.open} open, ${g.isShut ? 'closed' : 'opened'}`} onPress={() => act.toggleGroup(g.id)}>
        <Box flexDirection="row" width="100%" gap="sm" alignItems="center" paddingY="xs">
          <Text dimColor>{g.isShut ? '▸' : '▾'}</Text>
          {g.n !== undefined && <Text dimColor tabular weight="semibold">{g.n}</Text>}
          <Box flexShrink={1} minWidth={0}><Text weight="semibold" wrap="truncate-end">{g.title}</Text></Box>
          <Box flexShrink={0} flexGrow={1}><Text size="footnote" dimColor tabular>{g.open} open</Text></Box>
          <Box width={10} flexShrink={0}>{g.total > 0 && bar(ui, [{ value: g.done, color: DONE }], g.total)}</Box>
        </Box>
      </Button>
      {!g.isShut && g.rows.map(i => drawGoal(ui, v, i, at, act))}
    </Box>
  )
}

export function drawPane(ui: Ui, v: View, act: Actions, at: Layout) {
  const { Box, Text, Button, Input } = ui
  const empty = (title: string, description: string) => (
    <Box flexDirection="column" alignItems="center" paddingY="lg">
      <Text weight="semibold">{title}</Text>
      <Text dimColor>{description}</Text>
    </Box>
  )
  return (
    <Box flexDirection="column" gap="lg">
      <Box flexDirection="column" gap="xs">
        <Text size="title" weight="bold">{v.project}</Text>
        {v.purpose && <Text maxLines={3}>{v.purpose}</Text>}
      </Box>
      {v.now.length > 0 && drawNow(ui, v, act)}
      {v.total > 0 && drawPhases(ui, v)}
      <Box flexDirection="row" gap="sm" alignItems="center">
        <Box flexGrow={1} flexShrink={1} minWidth={0}>
          {v.openCount > 0 && <Input key="search" placeholder="Search goals" value={v.query} submitLabel="search" onInput={act.search} onSubmit={act.search} />}
        </Box>
        {v.query && <Button key="clear" plain dimColor onPress={() => act.search('')}>Clear</Button>}
        {!v.draft && <Button key="draft:new" onPress={() => act.create()}>New goal</Button>}
      </Box>
      {v.draft && drawDraft(ui, v, v.draft, act)}
      {v.q && v.shown.length > 0 && <Text size="caption" dimColor>{v.shown.length} of {v.openCount} match</Text>}
      {v.openCount === 0 && empty('Nothing open', v.total ? 'Every goal here is done.' : 'Add the first one with New goal.')}
      {v.openCount > 0 && v.shown.length === 0 && empty('No goals match', 'Change the search or clear it.')}
      {v.bySection.map(g => drawSection(ui, v, g, at, act))}
    </Box>
  )
}
