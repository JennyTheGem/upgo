import type { Register } from 'claude-code'

import { drawPane, drawWidget } from './app'
import { GLYPHS, HINT_GAP, fitHints, litCells, percent, ruleParts, tagWord, truncate, width, wrapText, wrapWords, type Hint } from './beyond'
import { locate } from './cli'
import { ACCENT, PANE, actions, filesOf, heard, prompt, rank, startDraft, syncStatus, view, type Item, type View } from './goals'

// How often to look for goals.json changes (ms).
const POLL_MS = 3000
const BAR = 20
// Below this many columns the app pane puts a goal's badges under its title.
const NARROW = 64
const WORK = `[${tagWord('WORK')}]`
const HERE = `[${tagWord('HERE')}]`
const HINTS: Hint[] = [['⇥', 'next goal'], ['↵', 'work on it']]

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
      await heard($, isStatusOn, stdout)
    }
    return ran
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'goals' }, async $ => {
    const opened = await $.ui.open({ id: PANE, title: 'Goals' })
    return { text: opened.isPlaced ? 'Goals pane opened.' : `Goals pane waits: ${opened.reason}`, isTextDisplayOnly: true }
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

    let v: View
    try {
      v = await view($)
    } catch {
      return empty('No goals.json here', 'Run `upgo init` to start tracking goals.')
    }
    const act = actions($, isStatusOn)
    if (e.surface !== 'terminal') {
      const ui = $.ui.resolve(e)
      return e.props.placement === 'widget' ? drawWidget(ui, v) : drawPane(ui, v, act, { isDesktop: e.surface === 'desktop', isNarrow: w < NARROW })
    }
    const { here, nextUp, q, opened, shown } = v

    // BeyondUI Meter, no thresholds: an accent bar, the percent, then the count.
    const ratio = v.total ? v.done / v.total : 0
    const after = `  ${v.done} of ${v.total} done`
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
              <Button key={`x:${i.id}`} plain dimColor onPress={() => act.toggleGoal(i.id)}>
                {isOpen ? GLYPHS.treeOpen : GLYPHS.treeClosed}
              </Button>
            ) : (
              <Text> </Text>
            )}
            <Text color={rank(i, isHere) ? ACCENT : undefined} dimColor={!rank(i, isHere)}>
              {' '}{isHere ? GLYPHS.pointer : i.working ? GLYPHS.mark : i.status === 'partial' ? GLYPHS.partial : GLYPHS.pending}{' '}
            </Text>
            <Box flexGrow={1} flexShrink={1}>
              <Button key={i.id} plain dimColor={quiet} onPress={() => act.fill(prompt(i))}>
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
    const hints = e.props.isFocused ? fitHints(HINTS, w) : []

    return (
      <Box flexDirection="column">
        <Text>
          <Text bold color={ACCENT}>{truncate(v.project, w - 12)}</Text>
          <Text dimColor>  {v.openCount} open</Text>
        </Text>
        {v.total > 0 && (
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
            <Button key="next" plain onPress={() => act.fill(prompt(nextUp))}>
              {truncate(nextUp.title, w - 8)}
            </Button>
          </Box>
        )}
        {v.openCount > 0 && (
          <Box flexDirection="row" marginTop={1}>
            <Box flexGrow={1} flexShrink={1}>
              <Input
                key="search"
                placeholder="Search goals"
                value={q}
                submitLabel="search"
                onInput={act.search}
                onSubmit={act.search}
              />
            </Box>
            {q && <Button key="clear" plain dimColor onPress={() => act.search('')}>clear</Button>}
          </Box>
        )}
        {q && shown.length > 0 && <Text dimColor>{shown.length} of {v.openCount} match</Text>}
        {v.openCount === 0 && empty('Nothing open', 'Add a goal with `upgo add`.')}
        {v.openCount > 0 && shown.length === 0 && empty('No goals match', 'Change the search or clear it.')}
        {v.phases.map(({ phase, label, quiet, count, groups }) => {
          const [before, head, rest] = ruleParts(`${label} ${count}`, w)
          return (
            <Box flexDirection="column" marginTop={1}>
              <Text>
                <Text dimColor>{before}</Text>
                {head && <Text bold dimColor={quiet} color={phase === 'now' ? ACCENT : undefined}> {head} </Text>}
                <Text dimColor>{rest}</Text>
              </Text>
              {groups.map(({ id, title, rows, isShut }) => (
                <Box flexDirection="column">
                  {groups.length > 1 && (
                    <Button key={`s:${id}`} plain dimColor onPress={() => act.toggleGroup(id)}>
                      {truncate(`${isShut ? GLYPHS.treeClosed : GLYPHS.treeOpen} ${title} ${rows.length}`, w)}
                    </Button>
                  )}
                  {!isShut && rows.map(i => row(i, quiet))}
                </Box>
              ))}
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

  // Desktop: right-click selected text to start a goal from it, finished in the pane.
  on('ui.render', { component: 'ContextMenu' }, async ($, e, next) => {
    const text = e.props.selection?.text.trim()
    if (!text || !(await locate($).catch(() => ''))) return next(e)
    const { Button } = $.ui.resolve(e)
    const start = async () => {
      await startDraft($, text)
      const opened = await $.ui.open({ id: PANE, title: 'Goals' })
      if (!opened.isPlaced) $.ui.toast('The new goal waits in the Goals pane')
    }
    return <Button key="goal" onPress={start}>Add as upgo goal</Button>
  })
}
