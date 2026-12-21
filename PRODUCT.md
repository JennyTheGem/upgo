# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

One developer (the owner) running many personal projects with Claude Code agents. She opens the dashboard both for a quick glance between tasks (what is now/next, pick items, copy them to Claude) and for longer planning sessions (reordering, editing, triaging goals across projects).

## Product Purpose

upgo keeps structured goals for every project: a `goals.json` per repo that agents only change through a validating CLI, a slim generated `goals.md` agents auto-load, and a local dashboard over every registered project. Success: at any moment she can see what matters across all projects and hand the right items to an agent in seconds.

## Positioning

Goals live in the repo next to the code and are agent-native: agents read and write them through a validated CLI, the human steers through the dashboard, and both stay in sync live.

## Operating Context

- Local only, `http://127.0.0.1:4141`, desktop browser, often beside a terminal running Claude Code.
- Live: when an agent changes a `goals.json`, the page updates by itself (SSE).
- Copy-for-agent ritual: tick items, Copy, paste into Claude.

## Capabilities and Constraints

- Items: id, section, title, body, phase (now, next, later, way later, maybe), status (planned, partial, done, dropped), size (S/M/L), scope tags, pointers, related refs, detail file, dates, note.
- Sections (numbered, ordered), traps.
- Dashboard actions: filter/search, read, edit, start/stop, phase/status change, done with note, drop with reason, reopen, reorder (drag or keyboard), undo, section, trap and suggestion management, multi-select copy.
- Project summary API gives per project: open, done, working and maybe counts, now and next goals, recently done, purpose, error.
- Done and dropped items stay in the file as the archive.

## Brand Commitments

- Dark theme.
- Outfit as the UI font.
- Ember accent (`#f46824`), the same look as nest.

## Evidence on Hand

Real goals data from registered projects; no marketing claims needed (personal local tool).

## Product Principles

- The agent is a first-class user: nothing in the UI may drift from what the CLI validates.
- Glanceable first: what is "now" across projects must be obvious without clicking.
- Live and trustworthy: the page reflects the files, never a stale copy.

## Design Rules

- UI comes from BeyondUI, copied into `web/src/components/beyond`, never linked. Nest's upgo page is the reference look.
- Type, colour, spacing and radius come from the tokens in `web/src/app.css` and BeyondUI's `index.css` (`tests/web/designSystem.test.ts` checks type).
- Labels are sentence case.
- Colour means something: phase and status get a tone, size and scope chips stay neutral.
- Focus is a 2px solid accent ring (`--color-focus-ring`), never a tinted one.
- Icons sit bare in their colour, no tinted rounded square behind them.
- One primary action per header. Destructive actions live in menus (or the error state that needs them).
- Comments say what the code does in plain words, no metaphors.
