// Goal ids this chat started with `upgo start` and has not stopped, finished or dropped.
export type Mine = string[]

declare module 'claude-code' {
  interface PluginState {
    'upgo-goals': {
      mine: Shaped<Mine>
      query: string
      // Goal ids opened to show their details.
      expanded: string[]
      // `<phase>:<section>` groups folded shut.
      folded: string[]
    }
  }
}
