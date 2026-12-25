export type Pin = { id: number; text: string; url?: string; isDone: boolean }

export type PinList = {
  items: Pin[]
  nextId: number
  /** When Claude last compared the list with its sources, in ms. */
  checkedAt?: number
}

/** One project's list as kept on disk, which claude-code-pins.el edits too. */
export type PinFile = PinList & { root: string }

export type PinChanges = {
  add?: { text: string; url?: string }[]
  edit?: { id: number; text?: string; url?: string; done?: boolean }[]
  remove?: number[]
  checked?: boolean
}

declare module 'claude-code' {
  interface PluginState {
    pins: { list: Shaped<PinList> }
  }
  interface McpToolInputs {
    mcp__pins__update: PinChanges
  }
}
