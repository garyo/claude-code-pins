import type { EngineInterface } from 'claude-code'

import type { PinFile, PinList } from '../types'
import { EMPTY } from './list'

const LOCK_RETRY_MS = 50
const LOCK_ATTEMPTS = 100
/** A lock is held for milliseconds, so one this old was left by a crash. */
const LOCK_STALE_MS = 3_000

async function projectRoot($: EngineInterface) {
  return (await $.session.repo())?.root ?? (await $.session.root())
}

async function pinFile($: EngineInterface) {
  const root = await projectRoot($)
  const config = (await $.env.get('CLAUDE_CONFIG_DIR')) ?? `${await $.env.get('HOME')}/.claude`
  const name = root.replaceAll('%', '%25').replaceAll('/', '%2F')
  return { root, path: `${config}/pins/${name}.json` }
}

async function readList($: EngineInterface, path: string): Promise<PinList> {
  if (!(await $.fs.exists(path))) return EMPTY
  const { items, nextId, checkedAt }: PinFile = JSON.parse(await $.fs.read(path))
  return { items, nextId, checkedAt }
}

async function takeLock($: EngineInterface, lock: string) {
  for (let attempt = 0; attempt < LOCK_ATTEMPTS; attempt++) {
    const { isSet } = await $.fs.write(lock, '', { ifVersion: 0 }).catch(() => ({ isSet: false }))
    if (isSet) return
    const held = await $.fs.stat(lock).catch(() => undefined)
    if (held && (await $.clock.now()) - held.mtimeMs > LOCK_STALE_MS) {
      await $.fs.remove(lock).catch(() => undefined)
    } else {
      await $.clock.sleep(LOCK_RETRY_MS)
    }
  }
  throw new Error(`Could not lock ${lock}`)
}

export async function loadList($: EngineInterface): Promise<PinList> {
  const { path } = await pinFile($)
  return readList($, path)
}

/** Replaces the project's list with `fn` of it, taking turns with Emacs and other sessions. */
export async function changeList($: EngineInterface, fn: (list: PinList) => PinList): Promise<PinList> {
  const { root, path } = await pinFile($)
  const lock = `${path}.lock`
  await takeLock($, lock)
  try {
    const list = fn(await readList($, path))
    const file: PinFile = { root, ...list }
    await $.fs.write(`${path}.tmp`, JSON.stringify(file))
    await $.fs.rename(`${path}.tmp`, path)
    return list
  } finally {
    await $.fs.remove(lock)
  }
}

/** Calls a function of claude-code-pins.el with this project's root. */
export async function callEmacs($: EngineInterface, name: 'claude-code-pins-show' | 'claude-code-pins-toggle') {
  const form = `(${name} ${JSON.stringify(await projectRoot($))})`
  const ran = await $.process
    .run(['emacsclient', '--eval', form], { timeoutMs: 5_000 })
    .catch(() => undefined)
  return ran?.exitCode === 0
}
