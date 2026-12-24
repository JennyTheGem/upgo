import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const PANE = {
  plugin: 'upgo-goals',
  component: 'Pane',
  requestId: 'upgo-goals',
  props: {
    title: 'Goals',
    isFocused: false,
    bodyColumns: 40,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

const GOALS = {
  project: 'demo',
  items: [
    { id: 'a', title: 'Ship it', phase: 'now', status: 'planned' },
    { id: 'b', title: 'Old', phase: 'now', status: 'done' },
    { id: 'c', title: 'Later thing', phase: 'later', status: 'planned' },
    { id: 'd', title: 'Half done', phase: 'now', status: 'partial' },
    { id: 'e', title: 'On it', phase: 'now', status: 'planned', working: true },
  ],
}

// The goal buttons' keys, in order: no toggles, section headers, next up or clear.
const goalKeys = async (ui: { findAll: (q: { type: string }) => Promise<{ key: string | undefined }[]> }) =>
  (await ui.findAll({ type: 'Button' })).map(b => b.key).filter(k => k && !k.includes(':') && k !== 'next' && k !== 'clear')

// The session root is /p/sub, goals.json sits one level up at /p.
function serve(on: On, disk: { text?: string; mtimeMs?: number }, reads = { n: 0 }, status: (string | undefined)[] = []) {
  on('ui.status', (_, e) => {
    status.push(e.text)
    return { value: undefined }
  })
  // The engine hands paths on absolute and OS-native.
  const at = (path: string) => path.replace(/\\/g, '/').endsWith('/p/goals.json')
  on('session.root', () => ({ value: '/p/sub' }))
  // The second path is upgo as npm installs it, see `shell`.
  on('fs.exists', (_, e) => ({ value: (at(e.path) && disk.text !== undefined) || /npm[\\/]node_modules[\\/]@uplift-beyond[\\/]upgo[\\/]dist[\\/]cli\.js$/.test(e.path) }))
  on('fs.read', (_, e) => {
    if (!at(e.path) || disk.text === undefined) throw new Error('ENOENT')
    reads.n++
    return { value: disk.text }
  })
  on('fs.stat', () => ({ value: { kind: 'file', size: 0, mtimeMs: disk.mtimeMs ?? 0, isLink: false } }))
  return reads
}

test('finds goals.json above the root, lists open goals, working then partial first', async ($, on) => {
  serve(on, { text: JSON.stringify(GOALS) })
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await goalKeys(ui)).toEqual(['e', 'd', 'a', 'c'])
    await ui.unmount()
  }
})

test('clicking a goal fills the prompt', async ($, on) => {
  let filled = ''
  serve(on, { text: JSON.stringify(GOALS) })
  on('prompt.fill', (_, e) => {
    filled = e.text
    return { isFilled: true }
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'a' })
  expect(filled).toBe('Work on upgo goal a: Ship it')
  await ui.unmount()
})

test('no goals.json shows a hint', async ($, on) => {
  serve(on, {})
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /No goals.json/ })).toBeTruthy()
  await ui.unmount()
})

test('a malformed goals.json still draws the pane', async ($, on) => {
  const disk: { text?: string } = {}
  serve(on, disk)
  const good = { id: 'a', title: 'Ship it', phase: 'now', status: 'planned' }
  for (const text of ['null', '{"items":{}}', JSON.stringify({ items: [null, { id: 'x', phase: 'now' }, good] })]) {
    disk.text = text
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect(await ui.find({ type: 'Text', text: /open/ })).toBeTruthy()
    await ui.unmount()
  }
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await goalKeys(ui)).toEqual(['a'])
  await ui.unmount()
})

test('the app pane survives odd values in goals.json', async ($, on) => {
  const disk: { text?: string } = {}
  serve(on, disk)
  const good = { id: 'a', title: 'Ship it', phase: 'now', status: 'planned', section: 1 }
  const files = {
    'empty title': { items: [good, { ...good, id: 'b', title: ' ' }] },
    'no id': { items: [good, { ...good, id: undefined }] },
    'same id twice': { items: [good, good] },
    'odd fields': { project: {}, items: [{ ...good, size: {}, body: {}, note: {} }] },
    'unknown phase': { items: [good, { ...good, id: 'b', phase: 'toString' }] },
    'same section twice': { sections: [{ n: 1, title: 'One' }, { n: 1, title: 'Two' }], items: [good] },
  }
  for (const surface of ['terminal', 'desktop'] as const) {
    for (const [name, file] of Object.entries(files)) {
      disk.text = JSON.stringify(file)
      const ui = await $.ui.mount({ ...PANE, surface })
      expect([surface, name, await goalKeys(ui)]).toEqual([surface, name, ['a']])
      expect([surface, name, !!(await ui.find({ type: 'Text', text: /1 open/ }))]).toEqual([surface, name, true])
      if (surface === 'desktop') {
        await ui.press({ key: 'a' })
        await ui.press({ key: 'draft:new' })
        expect([name, !!(await ui.find({ type: 'Input', key: 'draft:title' }))]).toEqual([name, true])
        await ui.press({ key: 'draft:cancel' })
        await ui.press({ key: 'a' })
      }
      await ui.unmount()
    }
  }
})

test('the pane redraws when goals.json changes, not before', async ($, on) => {
  const disk = { text: JSON.stringify(GOALS), mtimeMs: 1 }
  const reads = serve(on, disk)
  const clock = mock.clock(on)
  on('command.register', () => ({ value: { command: 'goals' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/p/sub', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await clock.advance(3000)
  const before = reads.n
  await clock.advance(3000)
  expect(reads.n).toBe(before)

  disk.text = JSON.stringify({ items: [{ id: 'z', title: 'New', phase: 'next', status: 'planned' }] })
  disk.mtimeMs = 2
  await clock.advance(3000)
  expect(await ui.find({ type: 'Button', key: 'z' })).toBeTruthy()
  await ui.unmount()
})

test('a narrow pane cuts long titles to fit and shows done progress', async ($, on) => {
  const long = { id: 'l', title: 'A very long goal title that never fits a narrow pane', phase: 'now', status: 'planned', size: 'M' }
  serve(on, { text: JSON.stringify({ ...GOALS, items: [...GOALS.items, long] }) })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal', props: { ...PANE.props, bodyColumns: 30 } })
  const button = await ui.find({ type: 'Button', key: 'l' })
  // 30 columns less the toggle and glyph (4), the WORK tag (7) and the size (2).
  expect(button?.text).toBe('A very long goal…')
  expect(await ui.find({ type: 'Text', text: /1 of 6 done/ })).toBeTruthy()
  await ui.unmount()
})

test("this chat's upgo start marks its goal, stop clears it, other commands do nothing", async ($, on) => {
  serve(on, { text: JSON.stringify(GOALS) })
  let stdout = ''
  on('tool.call', () => ({ result: { stdout, stderr: '', interrupted: false } }))
  const run = async (command: string, out: string) => {
    stdout = out
    await $.tool.call({ tool: 'Bash', command })
  }
  const draw = async () => {
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const keys = await goalKeys(ui)
    const line = await ui.find({ type: 'Text', text: /^This chat/ })
    await ui.unmount()
    return { keys, line: line?.text }
  }

  await run('echo done a', 'done a\n')
  expect((await draw()).line).toBeUndefined()

  await run('upgo start a', '\x1b[32mworking on a\x1b[0m\n')
  expect(await draw()).toEqual({ keys: ['a', 'e', 'd', 'c'], line: 'This chat Ship it' })

  await run('upgo stop a', 'stopped a\n')
  expect((await draw()).line).toBeUndefined()
})

test('search keeps the goals whose id, title or note has every word, clear brings all back', async ($, on) => {
  serve(on, { text: JSON.stringify({ ...GOALS, items: [...GOALS.items, { id: 'n', title: 'Notes', phase: 'next', status: 'planned', note: 'ship the docs' }] }) })
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const keys = () => goalKeys(ui)
    await ui.input({ key: 'search', text: 'SHIP', kind: 'change' })
    expect(await keys()).toEqual(['a', 'n'])
    await ui.input({ key: 'search', text: 'ship docs', kind: 'change' })
    expect(await keys()).toEqual(['n'])
    await ui.input({ key: 'search', text: 'zzz', kind: 'change' })
    expect(await ui.find({ type: 'Text', text: /No goals match/ })).toBeTruthy()
    await ui.press({ key: 'clear' })
    expect(await keys()).toEqual(['e', 'd', 'a', 'n', 'c'])
    await ui.unmount()
  }
})

const RICH = {
  project: 'demo',
  sections: [{ n: 1, title: 'Core' }, { n: 2, title: 'Dashboard' }],
  items: [
    { id: 'w', title: 'Taken', phase: 'now', status: 'planned', section: 1, working: true },
    { id: 'd', title: 'Dash', phase: 'now', status: 'planned', section: 2, body: 'Build the board', pointers: { files: ['web/Board.tsx'] } },
    { id: 'c', title: 'Core', phase: 'now', status: 'planned', section: 1, note: 'keep it small' },
    { id: 'l', title: 'Later', phase: 'later', status: 'planned', section: 2 },
  ],
}

test('a goal with details opens under its row and closes again', async ($, on) => {
  serve(on, { text: JSON.stringify(RICH) })
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    // The app has no arrow: the row itself opens.
    const key = surface === 'terminal' ? 'x:d' : 'd'
    expect(await ui.find({ type: 'Button', key: 'x:w' })).toBeUndefined()
    await ui.press({ key })
    expect(await ui.find({ type: 'Text', text: 'Build the board' })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: 'web/Board.tsx' })).toBeTruthy()
    await ui.press({ key })
    expect(await ui.find({ type: 'Text', text: 'Build the board' })).toBeUndefined()
    await ui.unmount()
  }
})

test('goals group by section in goals.md order, a header folds its group, a search opens it', async ($, on) => {
  serve(on, { text: JSON.stringify(RICH) })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await goalKeys(ui)).toEqual(['w', 'c', 'd', 'l'])
  // One section in Later: no header there.
  expect(await ui.find({ type: 'Button', key: 's:later:2' })).toBeUndefined()
  await ui.press({ key: 's:now:1' })
  expect(await goalKeys(ui)).toEqual(['d', 'l'])
  await ui.input({ key: 'search', text: 'core', kind: 'change' })
  expect(await goalKeys(ui)).toEqual(['c'])
  await ui.unmount()
})

test('next up skips goals someone works on and fills the prompt', async ($, on) => {
  let filled = ''
  serve(on, { text: JSON.stringify(RICH) })
  on('prompt.fill', (_, e) => {
    filled = e.text
    return { isFilled: true }
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'next' })
  expect(filled).toBe('Work on upgo goal c: Core')
  await ui.unmount()
})

test('a working mark older than 12 hours is free again', async ($, on) => {
  let filled = ''
  const stale = { ...RICH, items: RICH.items.map(i => (i.id === 'w' ? { ...i, working: '2020-01-01T00:00:00.000Z' } : i)) }
  serve(on, { text: JSON.stringify(stale) })
  on('prompt.fill', (_, e) => {
    filled = e.text
    return { isFilled: true }
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'next' })
  expect(filled).toBe('Work on upgo goal w: Taken')
  await ui.unmount()
})

for (const statusLine of [true, false]) {
  test(`the status line shows this chat's goal only with the setting ${statusLine ? 'on' : 'off'}`, { options: { statusLine } }, async ($, on) => {
    const status: (string | undefined)[] = []
    serve(on, { text: JSON.stringify(GOALS) }, { n: 0 }, status)
    on('tool.call', () => ({ result: { stdout: 'working on a\n', stderr: '', interrupted: false } }))
    await $.tool.call({ tool: 'Bash', command: 'upgo start a' })
    expect(status.at(-1)).toBe(statusLine ? 'goal: Ship it' : undefined)
  })
}

// upgo on PATH as npm installs it on Windows. Keeps each upgo call's arguments and answers `reply`.
function shell(on: On, reply: { exitCode?: number; stdout?: string; stderr?: string } = {}) {
  const calls: string[][] = []
  on('session.machine', () => ({ value: { sysname: 'Windows_NT', release: '', machine: 'x86_64', packageManagers: [], runtimes: [] } }))
  on('process.run', (_, e) => {
    const out = { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false }
    if (e.argv[0] === 'where.exe') return { value: { ...out, stdout: 'C:\\npm\\upgo\r\nC:\\npm\\upgo.cmd\r\n' } }
    calls.push([...e.argv])
    return { value: { ...out, ...reply } }
  })
  return calls
}
const DESK = { ...PANE, surface: 'desktop' } as const

test('desktop: Work on it fills the prompt, Done asks once more, Stop shows only for goals in work', async ($, on) => {
  const filled: string[] = []
  const calls = shell(on, { stdout: 'done d\n' })
  serve(on, { text: JSON.stringify(RICH) })
  on('prompt.fill', (_, e) => {
    filled.push(e.text)
    return { isFilled: true }
  })
  const ui = await $.ui.mount(DESK)
  await ui.press({ key: 'd' })
  await ui.press({ key: 'do:work:d' })
  expect(filled).toEqual(['Work on upgo goal d: Dash'])
  expect(await ui.find({ type: 'Button', key: 'do:stop:d' })).toBeUndefined()

  await ui.press({ key: 'do:done:d' })
  expect(calls).toEqual([])
  await ui.press({ key: 'do:done:d' })
  expect(calls.map(c => c.slice(2))).toEqual([['done', expect.stringMatching(/^--dir=.*p\/$/), '--', 'd']])
  expect(calls[0]![0]).toBe('node')

  await ui.press({ key: 'w' })
  await ui.press({ key: 'do:stop:w' })
  expect(calls[1]![2]).toBe('stop')
  await ui.unmount()
})

test('desktop: the minimized pane shows the next goal and the progress, nothing to press', async ($, on) => {
  serve(on, { text: JSON.stringify(RICH) })
  const ui = await $.ui.mount({ ...DESK, props: { ...PANE.props, placement: 'widget' } })
  expect(await ui.find({ type: 'Text', text: 'Core' })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: '0 of 4 done' })).toBeTruthy()
  expect(await ui.findAll({ type: 'Button' })).toEqual([])
  await ui.unmount()
})

const MENU = { plugin: 'upgo-goals', surface: 'desktop', component: 'ContextMenu' } as const

test('desktop: selected text becomes a goal, its text never read as a flag', async ($, on) => {
  const calls = shell(on)
  serve(on, { text: JSON.stringify(RICH) })
  on('ui.open', () => ({ value: { isPlaced: true } }))
  const menu = await $.ui.mount({ ...MENU, props: { selection: { text: '--force  the build & more\nsecond line' } } })
  await menu.press({ key: 'goal' })
  await menu.unmount()

  const ui = await $.ui.mount(DESK)
  await ui.select({ key: 'draft:section', value: '2' })
  await ui.press({ key: 'draft:add' })
  expect(calls[0]!.slice(2)).toEqual(['add', '--section=2', '--phase=next', '--body=--force  the build & more\nsecond line', expect.stringMatching(/^--dir=/), '--', '--force the build & more'])
  expect(await ui.find({ type: 'Input', key: 'draft:title' })).toBeUndefined()
  await ui.unmount()
})

test('desktop: two presses at once run upgo once', async ($, on) => {
  const calls = shell(on)
  serve(on, { text: JSON.stringify(RICH) })
  const ui = await $.ui.mount(DESK)
  await ui.press({ key: 'draft:new' })
  await ui.input({ key: 'draft:title', text: 'Fix it', kind: 'change' })
  await Promise.all([ui.press({ key: 'draft:add' }), ui.press({ key: 'draft:add' })])
  expect(calls.map(c => c[2])).toEqual(['add'])

  await ui.press({ key: 'd' })
  await ui.press({ key: 'do:done:d' })
  await Promise.all([ui.press({ key: 'do:done:d' }), ui.press({ key: 'do:done:d' })])
  expect(calls.map(c => c[2])).toEqual(['add', 'done'])
  await ui.unmount()
})

test('desktop: a goals.json at the top of a drive still names that folder', async ($, on) => {
  const calls = shell(on)
  on('ui.status', () => ({ value: undefined }))
  on('session.root', () => ({ value: 'E:\\sub' }))
  on('fs.exists', (_, e) => ({ value: /^E:[\\/]goals\.json$|cli\.js$/.test(e.path) }))
  on('fs.read', () => ({ value: JSON.stringify(RICH) }))
  const ui = await $.ui.mount(DESK)
  await ui.press({ key: 'w' })
  await ui.press({ key: 'do:stop:w' })
  expect(calls[0]!.slice(2)).toEqual(['stop', '--dir=E:/', '--', 'w'])
  await ui.unmount()
})

test('desktop: a goal upgo refuses stays in the form and says why', async ($, on) => {
  const toasts: (string | undefined)[] = []
  shell(on, { exitCode: 1, stderr: 'no such section\n' })
  serve(on, { text: JSON.stringify(RICH) })
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  const menu = await $.ui.mount({ ...MENU, props: { selection: { text: 'Fix it' } } })
  await menu.press({ key: 'goal' })
  await menu.unmount()
  const ui = await $.ui.mount(DESK)
  await ui.press({ key: 'draft:add' })
  expect(toasts).toEqual(['no such section'])
  expect(await ui.find({ type: 'Input', key: 'draft:title' })).toBeTruthy()
  await ui.press({ key: 'draft:cancel' })
  expect(await ui.find({ type: 'Input', key: 'draft:title' })).toBeUndefined()
  await ui.unmount()
})

test('desktop: no menu row without a selection or a goals.json', async ($, on) => {
  const disk: { text?: string } = { text: JSON.stringify(RICH) }
  serve(on, disk)
  const rows = async (props: { selection?: { text: string } }) => {
    const menu = await $.ui.mount({ ...MENU, props })
    const found = await menu.findAll({ type: 'Button' })
    await menu.unmount()
    return found.length
  }
  expect(await rows({})).toBe(0)
  expect(await rows({ selection: { text: 'Fix it' } })).toBe(1)
  disk.text = undefined
  expect(await rows({ selection: { text: 'Fix it' } })).toBe(0)
})

test('every app surface draws the pane, with and without goals', async ($, on) => {
  const disk: { text?: string } = {}
  serve(on, disk)
  for (const text of [undefined, '{"items":[]}', JSON.stringify(RICH)]) {
    disk.text = text
    for (const surface of ['desktop', 'vscode', 'mobile'] as const) {
      const ui = await $.ui.mount({ ...PANE, surface })
      expect(await ui.find({ type: 'Text' })).toBeTruthy()
      await ui.unmount()
    }
  }
})

test('desktop: the pane reads like the web UI, sections hold every phase and fold', async ($, on) => {
  const goals = { ...RICH, purpose: 'Ship the demo', items: [...RICH.items, { id: 'x', title: 'Gone', phase: 'now', status: 'done', section: 2 }] }
  serve(on, { text: JSON.stringify(goals) })
  const ui = await $.ui.mount(DESK)
  for (const text of ['Ship the demo', '20% done, 4 open', 'In progress']) expect(await ui.find({ type: 'Text', text })).toBeTruthy()
  expect(await goalKeys(ui)).toEqual(['w', 'c', 'd', 'l'])
  await ui.press({ key: 's:section:2' })
  expect(await goalKeys(ui)).toEqual(['w', 'c'])
  // A search opens the folded section.
  await ui.input({ key: 'search', text: 'later', kind: 'change' })
  expect(await goalKeys(ui)).toEqual(['l'])
  await ui.unmount()
})

test('desktop: with nothing in Now the first two Next goals stand in', async ($, on) => {
  const next = ['p', 'q', 'r'].map(id => ({ id, title: `Goal ${id}`, phase: 'next', status: 'planned' }))
  serve(on, { text: JSON.stringify({ items: next }) })
  const ui = await $.ui.mount(DESK)
  expect(await ui.find({ type: 'Text', text: 'Nothing in Now. Up next:' })).toBeTruthy()
  expect((await ui.findAll({ type: 'Button' })).map(b => b.key).filter(k => k?.startsWith('now:'))).toEqual(['now:p', 'now:q'])
  await ui.unmount()
})

test('desktop: the phase bar has no gap at its end', async ($, on) => {
  const thirds = ['now', 'next', 'later'].map(phase => ({ id: phase, title: phase, phase, status: 'planned' }))
  serve(on, { text: JSON.stringify({ items: thirds }) })
  const ui = await $.ui.mount(DESK)
  const parts = (await ui.findAll({ type: 'Box' })).map(b => b.props).filter(p => p.height === '100%')
  expect(parts.slice(0, 3).map(p => p.width)).toEqual(['33%', '34%', '33%'])
  await ui.unmount()
})

test('desktop: maybes stay out of the percent and the bar, a tiny part still shows', async ($, on) => {
  const many = (n: number, phase: string, status: string) => Array.from({ length: n }, (_, i) => ({ id: `${phase}${status}${i}`, title: 'Goal', phase, status }))
  serve(on, { text: JSON.stringify({ items: [...many(297, 'now', 'done'), ...many(1, 'now', 'planned'), ...many(2, 'next', 'planned'), ...many(9, 'maybe', 'planned')] }) })
  const ui = await $.ui.mount(DESK)
  expect(await ui.find({ type: 'Text', text: '99% done, 3 open' })).toBeTruthy()
  const parts = (await ui.findAll({ type: 'Box' })).map(b => b.props).filter(p => p.height === '100%')
  // Done, now and next, then the one section's bar.
  expect(parts.map(p => p.width)).toEqual(['99%', '0%', '1%', '99%'])
  expect(parts.every(p => Number(p.minWidth) > 0)).toBe(true)
  await ui.unmount()
})

test('desktop: New goal opens an empty form', async ($, on) => {
  serve(on, { text: JSON.stringify(RICH) })
  const ui = await $.ui.mount(DESK)
  await ui.press({ key: 'draft:new' })
  expect((await ui.find({ type: 'Input', key: 'draft:title' }))?.props.value).toBe('')
  await ui.press({ key: 'draft:cancel' })
  expect(await ui.find({ type: 'Button', key: 'draft:new' })).toBeTruthy()
  await ui.unmount()
})

test("the command's reply costs no tokens: shown, never sent to the model", async ($, on) => {
  serve(on, { text: JSON.stringify(RICH) })
  on('ui.open', () => ({ value: { isPlaced: true } }))
  const ran = await $.command.run({ command: 'goals', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })
  expect(ran.text).toBe('Goals pane opened.')
  expect(ran.isTextDisplayOnly).toBe(true)
})
