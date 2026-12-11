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
  on('fs.exists', (_, e) => ({ value: at(e.path) && disk.text !== undefined }))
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
    expect(await ui.find({ type: 'Button', key: 'x:w' })).toBeUndefined()
    await ui.press({ key: 'x:d' })
    expect(await ui.find({ type: 'Text', text: 'Build the board' })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: 'web/Board.tsx' })).toBeTruthy()
    await ui.press({ key: 'x:d' })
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
