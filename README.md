# upgo

Structured goals for every project. Each project keeps a `goals.json` that agents only touch through the validating `upgo` CLI, a slim generated `goals.md` for agent context, and a local dashboard over every registered project.

## Install

```
npm i -g @uplift-beyond/upgo
```

Then `upgo help`. The agent skill ships in the package: copy `$(npm root -g)/@uplift-beyond/upgo/skill/SKILL.md` to `~/.claude/skills/upgo/SKILL.md`.

## Setup from source

- Node 22.18+ (it runs the `.ts` files directly). `npm install` in this folder.
- Put this folder on your PATH: `upgo.cmd` serves cmd/PowerShell, `upgo` serves Git Bash and other shells. Without PATH: `node <upgo folder>/cli.ts`.
- `npm run build` builds the dashboard into `web/dist` (`start.bat` does it when missing).
- The agent skill is `skill/SKILL.md`. Link it into `~/.claude/skills/upgo` (a symlink or junction), so editing it here is what Claude loads.

## The dashboard

`upgo ui` serves `http://127.0.0.1:4141` and opens it. It only listens on this machine.

On Windows, `upgo config tray on` makes `upgo ui` run hidden with a tray icon instead of a console window: click it to open the dashboard, right-click for Quit. `upgo ui --tray` / `--no-tray` overrides it once. Settings live in `~/.upgo/settings.json`.

- **Projects**: pick one on the left. Every registered project shows its open count and a done bar; finished ones sit in their own **Finished** list below, and one that cannot be read shows why. Drag the divider to resize the list.
- **All projects**: totals, open goals by phase, everything in progress, and a sortable table of all projects.
- **Project menu**: right-click a project to open it, favorite it (kept on top, saved in this browser; the star in its header does the same), copy its now goals for an agent or its path, rename or unregister it.
- **Project page**: name, purpose (click it to edit), the **Now** list (with nothing in it, the first next goals and a button to move them up) and progress by phase (open maybes are listed but count for no % or bar), then the tabs **Goals**, **Suggestions**, **Map** and **Progress**.
- **Filters**: search (id, title, body, note, pointers), Phase, Status, Section, Size, Scope. Done, dropped and archived goals stay hidden until **Show done and dropped** is on.
- **Read**: click a goal's title to open a panel with its body, note, pointers, related goals, dates and detail file, with Markdown rendered. A related goal is a link, also into another project.
- **Change**: right-click a goal or use its menu: edit, start or stop, done (with a note if you like), drop (asks a reason, with presets), reopen, phase, status, copy, move and delete. Done, drop, reopen, delete, moves and phase or status changes show an **Undo**.
- **In progress**: a goal an agent marked with `upgo start`. A mark nobody renews with another `upgo start` expires after 12 hours, so a crashed agent does not hold a goal forever.
- **Reorder**: drag a goal by its handle, also into another section. Keyboard: Alt+Up / Alt+Down moves the focused goal one step; or Space on a row picks it up, arrows move it, Space drops it, Escape cancels.
- **Sections and traps**: add, rename, move and delete sections (right-click works too), and add, edit or delete traps (edit and delete have an **Undo**), on the Goals tab.
- **Copy for an agent**: tick goals (shift-click for a range), press **Copy for agent** in the bar, paste into Claude. It gets `id: title` plus the body and reads the rest itself with `upgo show <id>`. **Copy as prompt** puts a line on top that tells the agent what to do: **Implement**, **Review** or **Plan**.
- **Suggestions**: ask an agent for ideas and it adds them with `upgo suggestion add`, with the section and size it would pick. `add` refuses an idea that repeats a goal (open, done or dropped) or another suggestion unless `--force`. Sort them by section or newest first and click a title to read one in full; one that repeats a dropped goal shows that goal and its reason. Promote it straight into a phase or through a filled-in goal form, copy it for an agent, drop it (saved as a dropped goal with your reason, so agents never suggest it again) or delete it, one at a time or several at once. Promote, drop and delete show an **Undo**.
- **Map**: open goals gathered around their section, with a line between related ones.
- **Progress**: goals done against all goals over time (open maybes left out), and a calendar of goals done per day.
- **Live**: when an agent changes a `goals.json` or `suggestions.json`, the page updates by itself.

## Working with agents

Agents follow the `upgo` skill. In practice:

- "work on `random-logouts`": the agent runs `upgo show` and `upgo start`, does the work, then `upgo done <id> --note "..."`.
- "pick up the next thing": `upgo next` prints the top now item (else the first next one) nobody is working on, in full.
- "what's in way later?": `upgo list --phase wayLater`. Done work: `upgo list --status done --section 5`.
- Bugs or gaps they find are added with `upgo add`; things everyone must know before touching an area become traps (`upgo trap add`).
- They cannot hand-edit `goals.json` or `goals.md`: a Claude hook blocks it.

## Adding a project

- **New repo**: `/init` in Claude runs `upgo init --purpose "..."`, seeds sections and items, and puts `@goals.md` at the top of CLAUDE.md. By hand: `upgo init --purpose "one line"` in the folder.
- **Repo with an old hand-written goals.md**: tell Claude "migrate goals". It does a dry run first (`upgo import goals.md --out <scratch>`), asks about anything unclear, then imports, runs `upgo init`, deletes `goals-completed.md` and rewrites the repo's roadmap rules.
- Any folder can be a project, git or not. Only `upgo init` registers one; nothing is scanned.

## CLI

`upgo help` lists everything. In a terminal the output gets the upex look (headings, aligned columns, colors; `NO_COLOR` turns colors off); piped output, what agents read, stays plain text. The common ones:

```
upgo projects                                  registered projects, open counts
upgo list [--phase later,wayLater] [--status done] [--section 5] [--search text] [--all]
upgo show <id>                                 one item in full (also project:id, also archived ones)
upgo next                                      the first now item (else first next) nobody is working on, in full
upgo add "Title" --section 5 --phase next --body "why" --files src/x.ts --size S
upgo edit <id> --phase later --status partial  same fields as add; --clear body,size,...
upgo done <id> --note "what shipped"           upgo drop <id> --reason "why not"
upgo reopen <id>                               upgo delete <id>   (mistakes and duplicates only)
upgo start <id>                                mark it as being worked on   upgo stop <id>   clear that
upgo move <id> --section 3 | --before <id> | --after <id> | --up | --down
upgo section list | add "Title" | rename 3 "Title" | move 3 --before 1 | delete 3
upgo trap list | add "Title" --body "..." | edit <id> | delete <id>
upgo suggestion context                        sections, every goal title and dropped reason, for agents to skim before suggesting
upgo suggestion list | add "Title" --body "..." [--section 1] [--size M] [--related demo:id] [--force] | delete <id...>
upgo suggestion edit <id> [--title t] [--body ..] [--section 1] [--size M] [--related ..] [--clear body,section,size,related]
upgo suggestion promote <id> [--section 1] [--size M] [--phase next]   add it as a goal (its own section, size and related by default), remove the suggestion
upgo suggestion drop <id...> --reason "..." [--section 1]   save as dropped goals, like the dashboard Drop
upgo check [--all] [--fix]                     validate one or every project; --fix repairs missing dates and a stale goals.md if goals.json is otherwise valid
upgo render                                    rewrite goals.md from goals.json
upgo archive [--months 6]                      move done items not updated for N months to goals-archive.json
upgo ui [--port 4141] [--no-open] [--tray | --no-tray]
upgo config [tray on|off]                      show or change settings
```

Every command works from inside the project folder, or anywhere with `--dir <path>` / `--project <id>`. `show`, `edit`, `done`, `drop`, `reopen`, `start` and `stop` also take a unique id prefix, and a typo suggests the closest id.

## What a project holds

- **`goals.json`** (committed with the repo): the source of truth. Sections (`n` is the § number, array order is display order), traps, and items. An item has an `id` (slug, unique per project), `section`, `title`, optional `body`, `phase` (`now`, `next`, `later`, `wayLater`, `maybe`), `status` (`planned`, `partial`, `done`, `dropped`), `size` (`S`/`M`/`L`), `scope`, `pointers` (`files`, `seam`, `depends`, `trap`, `how`, `check`, `options`, `where`), `detail` (a `.md` file in the repo), `related` (`project:id` refs, also across projects), dates, `note` (done note or drop reason) and `working` (when someone started on it: `upgo start` sets or renews it, `upgo stop`, done and drop clear it, and it expires after 12 hours; older files hold `true`). Done and dropped items stay in the file until `upgo archive` moves done ones older than N months (default 6) to `goals-archive.json` (committed too). Archived items still resolve as `related` refs, show with `upgo show`, block repeat suggestions and still count toward the dashboard's done and %; dropped ones always stay.
- **`goals.md`** (committed, generated): what CLAUDE.md auto-loads with `@goals.md`. Traps, then the open now/next/later items one line each; way later and maybe show as counts; done and dropped never appear.
- **`suggestions.json`** (gitignored by `upgo init` in a git repo): ideas an agent left for the user, managed with `upgo suggestion`, never in `goals.md`.
- **`docs/goalsDetails/*.md`**: long-form detail for an open item, linked through `detail`.
- **Hooks** installed by `upgo init`: a git pre-commit that runs `upgo check` (a broken `goals.json`, `goals-archive.json` or `suggestions.json`, or a stale `goals.md`, blocks the commit), and a PreToolUse hook in the repo's `.claude/settings.json` that stops agents from editing `goals.json`, `goals.md`, `goals-archive.json` and `suggestions.json` by hand.

Outside the projects: `~/.upgo/registry.json` (which projects exist; `UPGO_REGISTRY` overrides the path, tests use it). An older `registry.json` in the upgo folder is copied there once.

## When something goes wrong

- **Commit blocked by the pre-commit hook**: run `upgo check` to see why. "goals.md is out of date" is fixed by `upgo render` (or `upgo check --fix`).
- **"goals.json was saved, but goals.md could not be written"**: the change is in; run `upgo render`. Do not repeat the command.
- **A write waits or says the file is locked**: another write holds `goals.json.lock`. A lock older than 10s is taken over automatically.
- **Dashboard says it is not built**: `npm run build` here.
- **This folder moved, or upgo was reinstalled somewhere else**: the installed hooks point at the old path and fail. Run `upgo init` again in each project.
- **Remove a project from the dashboard**: right-click it, Unregister, or `upgo forget <id>`. Its files stay where they are.
- **Rename a project**: Rename in its right-click menu, or `upgo rename <id> <new-id>`. Refs to it from other registered projects follow; the folder stays put.

## Pieces

- `src/core/`: zod schema, store (lock + atomic writes), mutations, ops, rules, checks, md renderer, importer.
- `cli.ts`: the CLI. `server.ts`: REST + SSE for the dashboard, 127.0.0.1 only.
- `web/`: React dashboard on copied-in BeyondUI components (`web/src/components/beyond`), the same look as nest's upgo page. `npm run icons` downloads icons new code names into `web/src/icons`.
- `goals.schema.json`: generated by `npm run schema`, gives VS Code autocomplete through `$schema`.
- `skill/SKILL.md`: the agent skill.
- `claude-mod/`: Claude Code mod, `/goals` opens a side pane with the open goals of every phase and the done progress (open maybes left out), grouped by section (headers fold), with a search box over id, title, body and note and a "Next up" button like `upgo next`. Click a goal to put it in the prompt, or its arrow to show body, note and files. The goal this chat started with `upgo start` shows on top, tagged `[HERE]`; the `statusLine` setting (in `/config`) also puts it in the status line. In the Claude desktop app the pane is laid out like the dashboard: the Now list, goals by phase as one bar, then the sections with a badge for each goal and **New goal**. Click a goal to open it, then **Work on it**, **Done** (press twice) or **Stop**; minimized it shows the goal in work and the progress; right-click selected text and pick **Add as upgo goal** to file it. Done, Stop and adding run `upgo` from your PATH. Install it with `claude plugin marketplace add <path to upgo>` then `/plugin install upgo-goals@upgo`; while developing, `claude --plugin-dir claude-mod` loads it with hot reload.

## License

MIT, see `LICENSE`.

## Develop

```
npm test          # everything (vitest)
npm run typecheck
npm run lint
npm run build     # dashboard into web/dist
npm run dev       # dashboard dev server, with `UPGO_DEV=1 upgo ui --no-open` running for the API
```
