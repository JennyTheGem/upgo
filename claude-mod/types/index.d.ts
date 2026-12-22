// Goal ids this chat started with `upgo start` and has not stopped, finished or dropped.
export type Mine = string[]
// A goal being written in the pane, before `upgo add`.
export type Draft = { title: string; body: string; section?: number; phase: string }

declare module 'claude-code' {
  interface PluginState {
    'upgo-goals': {
      mine: Shaped<Mine>
      query: string
      // Goal ids opened to show their details.
      expanded: string[]
      // Groups folded shut: `<phase>:<section>` in the terminal, `section:<section>` in the apps.
      folded: string[]
      draft: Shaped<Draft | null>
      // The goal whose Done was pressed once, '' for none.
      confirm: string
    }
  }
}
