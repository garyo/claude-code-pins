import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { PinList } from '../types'
import { callEmacs, changeList, loadList } from './files'
import { age, applyChanges, clearDone, describe, EMPTY, openItems, toggle, unknownIds } from './list'

const PANE = { id: 'pins', title: 'Pins' }
const SHORTCUT = 'ctrl+x l'
const INLINE_ITEMS = 3
const SYNC_MS = 5_000
const EMACS_FAILED = 'Emacs did not answer, so the pins are not shown.'
const PIN_LAST = 'Pin your last list so I can work through it.'

const pins = atom({ plugin: 'pins', key: 'list' } as const, EMPTY, { shape: 'list-1' })

const TOOL_DESCRIPTION = `The user's pinned list for this project: open items THEY are working through, shown beside the chat. It is not your own task list.
- Add items only when the user asks you to pin something. If new items come up otherwise, offer to pin them.
- When asked to pin a list you gave, add one item per thing still to do, review or decide, in a sensible working order. Leave out findings and finished work. Do not add what is already pinned.
- Keep each text short (about 60 characters), starting with its reference and a verb: "#310: approve", "#307: decide on the option name". Give a url when you know one.
- Without being asked, mark items done, or reword them, as soon as the conversation shows they are done or have changed. Do not mark an item done on a guess.
- When asked to refresh the pins, check each open item against its source (GitHub, git, files), update the list, then set checked to true. Never set checked otherwise, not even when pinning a new list.
Call it with no arguments to read the list.`

const TOOL_SCHEMA = {
  type: 'object',
  properties: {
    add: {
      type: 'array',
      items: {
        type: 'object',
        properties: { text: { type: 'string' }, url: { type: 'string' } },
        required: ['text'],
      },
    },
    edit: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          text: { type: 'string' },
          url: { type: 'string' },
          done: { type: 'boolean' },
        },
        required: ['id'],
      },
    },
    remove: { type: 'array', items: { type: 'integer' }, description: 'Ids to delete' },
    checked: { type: 'boolean', description: 'Only on a refresh: every open item was just looked up at its source' },
  },
}

/** Whether claude-code-pins.el shows the list, in place of the pane. */
const isInEmacs = async ($: EngineInterface) => (await $.env.get('CLAUDE_CODE_PINS_VIEWER')) === 'emacs'

const isPaneUp = async ($: EngineInterface) =>
  (await $.ui.panes()).some(pane => pane.id === PANE.id && pane.isPlaced)

async function showStatus($: EngineInterface, list: PinList) {
  const count = openItems(list).length
  const isNeeded = count > 0 && !(await isPaneUp($))
  const hint = (await isInEmacs($)) ? '/pins' : SHORTCUT
  $.ui.status(isNeeded ? `${count} pinned (${hint})` : undefined)
}

async function show($: EngineInterface, list: PinList) {
  if (JSON.stringify(list) !== JSON.stringify(await read($, pins))) await update($, pins, () => list)
  await showStatus($, list)
}

/** Brings in what Emacs and other sessions of this project wrote. */
async function sync($: EngineInterface): Promise<PinList> {
  const list = await loadList($)
  await show($, list)
  return list
}

async function change($: EngineInterface, fn: (list: PinList) => PinList): Promise<PinList> {
  const list = await changeList($, fn)
  await show($, list)
  return list
}

async function openPane($: EngineInterface) {
  const { isPlaced } = await $.ui.open(PANE)
  await showStatus($, await read($, pins))
  return isPlaced
}

/** Puts the list in view; resolves to whether it is. */
const reveal = async ($: EngineInterface) =>
  (await isInEmacs($)) ? callEmacs($, 'claude-code-pins-show') : openPane($)

async function closePane($: EngineInterface) {
  await $.ui.close({ id: PANE.id })
  await showStatus($, await read($, pins))
}

async function togglePane($: EngineInterface) {
  if (await isPaneUp($)) await closePane($)
  else await openPane($)
}

export const register: Register = on => {
  // The list as Claude last read it, so a prompt carries it only after a change.
  let told = describe(EMPTY)

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'pins',
      description: 'Show or hide your pinned items',
      immediate: true,
    })
    await $.command.register({
      name: 'pin',
      description: "Pin an item, or with no text, Claude's last list",
      argumentHint: '[text]',
    })
    await $.tool.register({
      name: 'update',
      title: 'Pins',
      description: TOOL_DESCRIPTION,
      inputSchema: TOOL_SCHEMA,
      isDeferred: false,
    })
    const list = await sync($)
    if (openItems(list).length > 0 && !(await isInEmacs($))) void openPane($)
    $.clock.every(SYNC_MS, () => sync($))
    $.clock.every(60_000, () => $.ui.invalidate('ui.render'))

    return next(e)
  })

  on('command.run', { command: 'pins' }, async $ => {
    if (!(await isInEmacs($))) await togglePane($)
    else if (!(await callEmacs($, 'claude-code-pins-toggle'))) return { text: EMACS_FAILED }
    return {}
  })

  on('command.run', { command: 'pin' }, async ($, e) => {
    const text = e.args.trim()
    if (text === '') {
      await $.prompt.submit({ text: PIN_LAST, asUser: true, consent: 'Typed /pin' })
      return {}
    }
    await change($, list => applyChanges(list, { add: [{ text }] }, 0))
    await reveal($)
    return { text: `Pinned: ${text}`, isTextDisplayOnly: true }
  })

  on('ui.key', { key: SHORTCUT }, async $ => {
    await togglePane($)
    return {}
  })

  // The person's own close (ctrl+x x or the pane's mark).
  on('ui.close', { id: PANE.id }, async ($, e, next) => {
    const closed = await next(e)
    await showStatus($, await read($, pins))
    return closed
  })

  on('tool.call', { tool: 'mcp__pins__update' }, async ($, e) => {
    const missing = unknownIds(await sync($), e)
    if (missing.length > 0) return { deny: `Nothing changed: no pin has id ${missing.join(', ')}.` }

    const now = await $.clock.now()
    const list = await change($, held => applyChanges(held, e, now))
    told = describe(list)
    const isHidden = e.add?.length ? !(await reveal($)) : false

    return {
      result: isHidden
        ? `${told}\n\nThe list is saved but not on screen; tell the user that /pins shows it.`
        : told,
    }
  })

  on('prompt.submit', async ($, e, next) => {
    const current = describe(await sync($))
    if (current === told) return next(e)
    told = current
    const note = `The user's pinned list now reads as follows. Keep it current with the pins tool; do not mention this note.\n${current}`

    return next({ ...e, context: [...(e.context ?? []), note] })
  })

  on('session.compact', ($, e, next) => {
    told = describe(EMPTY)
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE.id }, async ($, e) => {
    const { Box, Button, Link, Text } = $.ui.resolve(e)
    const list = await read($, pins)
    const open = openItems(list)
    const isInline = e.props.placement === 'inline'
    const shown = isInline ? open.slice(0, INLINE_ITEMS) : list.items
    const checked =
      list.checkedAt === undefined
        ? 'not checked yet'
        : `checked ${age((await $.clock.now()) - list.checkedAt)}`

    const rows = shown.map(({ id, text, url, isDone }) => (
      <Box gap={1}>
        <Button
          key={`pin-${id}`}
          label={`${isDone ? '☑' : '☐'} ${text}`}
          plain
          onPress={() => change($, held => toggle(held, id))}
        >
          <Box gap={1}>
            <Text dimColor={isDone}>{isDone ? '☑' : '☐'}</Text>
            <Text dimColor={isDone} strikethrough={isDone}>
              {text}
            </Text>
          </Box>
        </Button>
        {url !== undefined && <Link href={url} label="↗" />}
      </Box>
    ))

    return (
      <Box flexDirection="column">
        <Text dimColor>
          {open.length} open · {checked}
          {isInline && open.length > shown.length ? ` · ${open.length - shown.length} more` : ''}
        </Text>
        {list.items.length === 0 && <Text dimColor>Ask Claude to pin its last list, or type /pin.</Text>}
        {isInline ? (
          <Box flexDirection="column">{rows}</Box>
        ) : (
          <Box flexDirection="column" overflowY="scroll">
            {rows}
          </Box>
        )}
        <Box gap={2}>
          {open.length < list.items.length && (
            <Button key="clear" label="Clear done" onPress={() => change($, clearDone)} />
          )}
          <Button key="hide" label="Hide" role="dismiss" onPress={() => closePane($)} />
        </Box>
      </Box>
    )
  })
}
