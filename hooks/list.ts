import type { PinChanges, PinList } from '../types'

export const EMPTY: PinList = { items: [], nextId: 1 }

export const openItems = (list: PinList) => list.items.filter(pin => !pin.isDone)

export function applyChanges(list: PinList, changes: PinChanges, now: number): PinList {
  const { add = [], edit = [], remove = [], checked = false } = changes
  const edits = new Map(edit.map(one => [one.id, one]))

  const kept = list.items
    .filter(pin => !remove.includes(pin.id))
    .map(pin => {
      const { text = pin.text, url = pin.url, done = pin.isDone } = edits.get(pin.id) ?? {}
      return { id: pin.id, text, url, isDone: done }
    })
  const added = add.map(({ text, url }, i) => ({
    id: list.nextId + i,
    text,
    url,
    isDone: false,
  }))

  return {
    items: [...kept, ...added],
    nextId: list.nextId + added.length,
    checkedAt: checked ? now : list.checkedAt,
  }
}

export const toggle = (list: PinList, id: number): PinList => ({
  ...list,
  items: list.items.map(pin => (pin.id === id ? { ...pin, isDone: !pin.isDone } : pin)),
})

export const clearDone = (list: PinList): PinList => ({ ...list, items: openItems(list) })

/** The ids in `changes` that the list does not hold. */
export function unknownIds(list: PinList, { edit = [], remove = [] }: PinChanges): number[] {
  const known = new Set(list.items.map(pin => pin.id))
  return [...edit.map(one => one.id), ...remove].filter(id => !known.has(id))
}

/** The list as Claude reads it. */
export function describe(list: PinList): string {
  if (list.items.length === 0) return 'The pinned list is empty.'
  return list.items
    .map(({ id, text, url, isDone }) =>
      [`${id}. [${isDone ? 'x' : ' '}] ${text}`, url].filter(Boolean).join(' '),
    )
    .join('\n')
}

export function age(ms: number): string {
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  return hours < 24 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`
}
