// Copied from BeyondUI src/tui (MIT): core/text, core/glyphs, core/status, Rule, Meter, KeyHints, EmptyState, SearchHighlight.
// Ink hooks dropped, the widths come from the pane's bodyColumns.

export const GLYPHS = {
  pointer: '›',
  treeOpen: '▾',
  treeClosed: '▸',
  mark: '●',
  partial: '◐',
  pending: '○',
  ellipsis: '…',
  rule: '─',
  barOn: '▰',
  barOff: '▱',
} as const

// Terminal columns, not string length: emoji and CJK take two, a joined emoji is one character.
type Grapheme = { segment: string; w: number }
let segmenter: Intl.Segmenter | undefined
const WIDE = /\p{Emoji_Presentation}|\uFE0F|[\u1100-\u115F\u2E80-\u303E\u3041-\u33FF\u3400-\u4DBF\u4E00-\u9FFF\uA000-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6\u{20000}-\u{3FFFD}]/u
const NARROW = /^[\x20-\x7e\u00a0-\u00ac\u00ae-\u02ff\u2010-\u2027\u2030-\u205e\u2190-\u21ff\u232b\u2500-\u25fc\u2605]*$/
const ZERO = /^[\u00ad\u200b-\u200f\u2060-\u2064\ufeff]+$/

const graphemes = (s: string): Grapheme[] =>
  NARROW.test(s)
    ? Array.from(s, segment => ({ segment, w: 1 }))
    : Array.from((segmenter ??= new Intl.Segmenter()).segment(s), g => ({ segment: g.segment, w: ZERO.test(g.segment) ? 0 : WIDE.test(g.segment) ? 2 : 1 }))

/** Visible columns of a plain string. */
export const width = (s: string) => (NARROW.test(s) ? s.length : graphemes(s).reduce((n, g) => n + g.w, 0))

/** Longest start of `s` that fits in `n` columns, never splitting a character. */
function fit(s: string, n: number) {
  let used = 0
  let out = ''
  for (const g of graphemes(s)) {
    if (used + g.w > n) break
    used += g.w
    out += g.segment
  }
  return out
}

/** `s` in `n` columns, the end cut to an ellipsis. */
export const truncate = (s: string, n: number, ellipsis: string = GLYPHS.ellipsis) =>
  n <= 0 ? '' : width(s) <= n ? s : n <= width(ellipsis) ? fit(ellipsis, n) : `${fit(s, n - width(ellipsis))}${ellipsis}`

/** `s` in rows of `n` columns, broken at the last space that fits, mid-word only when a word is wider than a row. */
export function wrapText(s: string, n: number): string[] {
  const out: string[] = []
  let rest = s
  while (width(rest) > n) {
    const head = fit(rest, n) || graphemes(rest)[0]!.segment
    const cut = rest[head.length] === ' ' ? head.length : head.lastIndexOf(' ')
    const take = cut > 0 ? head.slice(0, cut) : head
    out.push(take)
    rest = rest.slice(take.length).replace(/^ +/, '')
  }
  if (rest || !out.length) out.push(rest)
  return out
}

/** `word` centred in four columns, so every tag is the same width: `[ WIP]`. */
export const tagWord = (word: string) => {
  const w = fit(word, 4)
  const space = 4 - width(w)
  return ' '.repeat(Math.ceil(space / 2)) + w + ' '.repeat(Math.floor(space / 2))
}

/** Rule columns before the label; the far side keeps at least one. */
const LEAD = 2
const ROOM = LEAD + 3

/** A labelled rule `── label ─────` in `w` columns: the rule before, the label cut to fit, the rule after. */
export function ruleParts(label: string, w: number): [string, string, string] {
  const line = (n: number) => GLYPHS.rule.repeat(Math.max(0, n))
  const shown = width(label) <= w - ROOM || w - ROOM > 1 ? truncate(label, w - ROOM) : ''
  return shown ? [line(LEAD), shown, line(w - ROOM + 1 - width(shown))] : [line(w), '', '']
}

/** Lit cells: none only at the minimum, all only at the maximum. */
export const litCells = (ratio: number, bar: number) =>
  ratio <= 0 ? 0 : ratio >= 1 ? bar : Math.min(bar - 1, Math.max(1, Math.round(ratio * bar)))

/** The percent in four columns. */
export const percent = (ratio: number) => `${Math.round(ratio * 100)}%`.padStart(4)

/** A key and what it does: `["↵", "work on"]`. */
export type Hint = readonly [key: string, word: string]
const GAP = 2
const hintsWidth = (hints: readonly Hint[]) => hints.reduce((n, [k, w], i) => n + (i ? GAP : 0) + width(k) + 1 + width(w), 0)

/** The hints that fit in `w` on one row, in order, until one does not. */
export function fitHints(hints: readonly Hint[], w: number): Hint[] {
  const out: Hint[] = []
  for (const h of hints) {
    if (hintsWidth([...out, h]) > w) break
    out.push(h)
  }
  return out
}
export const HINT_GAP = ' '.repeat(GAP)

function greedy(words: string[], n: number) {
  const rows: string[] = []
  for (const word of words) {
    const last = rows.at(-1)
    if (last !== undefined && width(last) + 1 + width(word) <= n) rows[rows.length - 1] = `${last} ${word}`
    else rows.push(word)
  }
  return rows
}

/** `s` in balanced rows of at most `n` columns, broken between words, so a centred line never leaves one word alone. */
export function wrapWords(s: string, n: number): string[] {
  const words = s.split(/\s+/).filter(Boolean)
  const count = greedy(words, n).length
  let m = Math.min(n, Math.max(0, ...words.map(width)))
  while (m < n && greedy(words, m).length > count) m++
  return greedy(words, m).map(r => truncate(r, n))
}

const SPECIAL = /[.*+?^${}()|[\]\\]/g

/** Every exact occurrence of `query` in `text`, case ignored, as [start, end] ranges. The query is plain text, not a pattern. */
export function findMatches(text: string, query: string): [number, number][] {
  if (!query) return []
  const re = new RegExp(query.replace(SPECIAL, '\\$&'), 'giu')
  return [...text.matchAll(re)].map(m => [m.index, m.index + m[0].length - 1])
}
