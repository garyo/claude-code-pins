import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { age, applyChanges, clearDone, describe as describeList, EMPTY, toggle } from '../hooks/list'

const HOUR = 3_600_000
const FILE = '/home/.claude/pins/%2Frepo.json'
const SAVED = {
  items: [
    { id: 1, text: '#310: approve', url: 'https://example.com/310', isDone: false },
    { id: 2, text: '#311: approve', isDone: false },
  ],
  nextId: 3,
  checkedAt: 0,
}

const pane = (placement: 'dock' | 'inline') =>
  ({
    plugin: 'pins',
    component: 'Pane',
    requestId: 'pins',
    surface: 'terminal',
    props: {
      title: 'Pins',
      isFocused: false,
      bodyColumns: 40,
      placement,
      scroll: { offset: 0, bodyRows: 20 },
      view: {},
    },
  }) as const

/** Stands in for the engine, and records what the mod asked of it. */
function engine(on: On, saved?: object, env: Record<string, string> = {}) {
  const seen = { isUp: false, status: undefined as string | undefined, context: [] as string[], ran: [] as string[] }
  const files = new Map<string, string>()
  if (saved) files.set(FILE, JSON.stringify({ root: '/repo', ...saved }))
  mock.env(on, { HOME: '/home', ...env })
  on('fs.exists', (_, e) => ({ value: files.has(e.path) }))
  on('fs.read', (_, e) => ({ value: files.get(e.path)! }))
  on('fs.write', (_, e) => {
    const isSet = e.ifVersion === undefined || !files.has(e.path)
    if (isSet) files.set(e.path, e.text)
    return { value: { isSet, version: 1 } }
  })
  on('fs.stat', () => ({ value: { kind: 'file', size: 0, mtimeMs: 0, isLink: false, version: 1 } }))
  on('fs.remove', (_, e) => {
    files.delete(e.path)
    return { value: undefined }
  })
  on('fs.rename', (_, e) => {
    files.set(e.to, files.get(e.from)!)
    files.delete(e.from)
    return { value: undefined }
  })
  on('process.run', (_, e) => {
    seen.ran.push(e.argv.join(' '))
    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  const clock = mock.clock(on, { now: 2 * HOUR })
  on('session.repo', () => ({ value: { root: '/repo', remote: null, internal: false, name: null } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('tool.register', () => ({ value: { tool: 'mcp__pins__update' } }))
  on('ui.panes', () => ({
    value: seen.isUp
      ? [{ id: 'pins', title: 'Pins', isShown: true, isFocused: false, isPlaced: true }]
      : [],
  }))
  on('ui.open', () => {
    seen.isUp = true
    return { value: { isPlaced: true } }
  })
  on('ui.close', () => {
    seen.isUp = false
    return { value: undefined }
  })
  on('ui.status', (_, e) => {
    seen.status = e.text
    return { value: undefined }
  })
  on('prompt.submit', (_, e) => {
    seen.context = [...(e.context ?? [])]
    return { text: e.text }
  })
  return { seen, clock, files }
}

const FROM_PERSON = { origin: { kind: 'composer' } } as const
const PROMPT = { text: 'hi', wait: false, ...FROM_PERSON } as const
const COMMAND = { args: '', presentation: { isFullscreen: true, columns: 160 }, ...FROM_PERSON } as const
const START = { cwd: '/repo', surface: 'terminal', isInteractive: true } as const

test('changes add, edit and remove, and never reuse an id', () => {
  const list = applyChanges(SAVED, { remove: [2], edit: [{ id: 1, done: true }], add: [{ text: 'new' }] }, 5)
  expect(describeList(list)).toBe('1. [x] #310: approve https://example.com/310\n3. [ ] new')
  expect(list.checkedAt).toBe(0)
  expect(clearDone(toggle(list, 3)).nextId).toBe(4)
  expect(applyChanges(EMPTY, { checked: true }, 5).checkedAt).toBe(5)
  expect(age(2 * HOUR)).toBe('2h ago')
})

test('a saved list opens at start, and a click checks an item off', async ($, on) => {
  const { seen } = engine(on, SAVED)
  await $.session.start(START)
  expect(seen.isUp).toBe(true)

  const ui = await $.ui.mount(pane('dock'))
  expect(await ui.find({ type: 'Text', text: /2 open · checked 2h ago/ })).toBeDefined()
  await ui.press({ key: 'pin-1' })
  expect(await ui.find({ type: 'Text', text: /1 open/ })).toBeDefined()
  await ui.press({ key: 'clear' })
  expect(await ui.find({ key: 'pin-1' })).toBeUndefined()
  await ui.press({ key: 'hide' })
  expect(seen.isUp).toBe(false)
  expect(seen.status).toBe('1 pinned (ctrl+x l)')
  await ui.unmount()
})

test('Claude pins items, and hears of the list again only after a change', async ($, on) => {
  const { seen } = engine(on)
  await $.session.start(START)
  expect(seen.isUp).toBe(false)

  const pinned = await $.tool.call({ tool: 'mcp__pins__update', add: [{ text: 'a' }, { text: 'b' }] })
  expect(pinned.result).toBe('1. [ ] a\n2. [ ] b')
  expect(seen.isUp).toBe(true)

  await $.prompt.submit(PROMPT)
  expect(seen.context).toEqual([])

  const ui = await $.ui.mount(pane('dock'))
  await ui.press({ key: 'pin-2' })
  await ui.unmount()
  await $.prompt.submit(PROMPT)
  expect(seen.context[0]).toMatch(/2\. \[x\] b/)
  await $.prompt.submit(PROMPT)
  expect(seen.context).toEqual([])
})

test('an unknown id changes nothing', async ($, on) => {
  engine(on, SAVED)
  await $.session.start(START)
  const refused = await $.tool.call({ tool: 'mcp__pins__update', edit: [{ id: 9, done: true }], remove: [1] })
  expect(refused.deny).toMatch(/no pin has id 9/)
  const same = await $.tool.call({ tool: 'mcp__pins__update' })
  expect(same.result).toBe(describeList(SAVED))
})

test('inline shows only the next few open items', async ($, on) => {
  const items = [1, 2, 3, 4, 5].map(id => ({ id, text: `item ${id}`, isDone: id === 1 }))
  engine(on, { items, nextId: 6 })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('inline'))
  expect(await ui.find({ key: 'pin-1' })).toBeUndefined()
  expect(await ui.find({ key: 'pin-4' })).toBeDefined()
  expect(await ui.find({ key: 'pin-5' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /4 open · not checked yet · 1 more/ })).toBeDefined()
  await ui.unmount()
})

test('/pins shows and hides; /pin adds an item', async ($, on) => {
  const { seen } = engine(on)
  await $.session.start(START)
  await $.command.run({ ...COMMAND, command: 'pins' })
  expect(seen.isUp).toBe(true)
  await $.command.run({ ...COMMAND, command: 'pins' })
  expect(seen.isUp).toBe(false)
  await $.command.run({ ...COMMAND, command: 'pin', args: 'call Phil' })
  const list = await $.tool.call({ tool: 'mcp__pins__update' })
  expect(list.result).toBe('1. [ ] call Phil')
})

test('an edit made in Emacs reaches the pane and Claude', async ($, on) => {
  const { seen, clock, files } = engine(on, SAVED)
  await $.session.start(START)
  await $.prompt.submit(PROMPT)
  const ui = await $.ui.mount(pane('dock'))
  files.set(FILE, JSON.stringify({ root: '/repo', ...toggle(SAVED, 1) }))
  await clock.advance(5_000)
  expect(await ui.find({ type: 'Text', text: /1 open/ })).toBeDefined()
  await ui.unmount()
  await $.prompt.submit(PROMPT)
  expect(seen.context[0]).toMatch(/1\. \[x\]/)
})

test('in Emacs the list shows there and never as a pane', async ($, on) => {
  const { seen, files } = engine(on, SAVED, { CLAUDE_CODE_PINS_VIEWER: 'emacs' })
  await $.session.start(START)
  await $.tool.call({ tool: 'mcp__pins__update', add: [{ text: 'c' }] })
  await $.command.run({ ...COMMAND, command: 'pins' })
  expect(seen.ran).toEqual([
    'emacsclient --eval (claude-code-pins-show "/repo")',
    'emacsclient --eval (claude-code-pins-toggle "/repo")',
  ])
  expect(seen.isUp).toBe(false)
  expect(seen.status).toBe('3 pinned (/pins)')
  expect([...files.keys()]).toEqual([FILE])
  expect(JSON.parse(files.get(FILE)!).root).toBe('/repo')
})

test('a lock left by a crash is broken', async ($, on) => {
  const { files } = engine(on, SAVED)
  await $.session.start(START)
  files.set(`${FILE}.lock`, '')
  const done = await $.tool.call({ tool: 'mcp__pins__update', edit: [{ id: 1, done: true }] })
  expect(done.result).toMatch(/1\. \[x\]/)
  expect(files.has(`${FILE}.lock`)).toBe(false)
})
