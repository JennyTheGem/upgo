// Shapes of the dashboard API. No Node or zod imports, so the web bundle can use this file directly.

import { SLUG, type Phase, type PointerKey, type Size, type Status } from "./vocab.ts"

export { PHASES as UPGO_PHASES, POINTER_KEYS as UPGO_POINTER_KEYS, SIZES as UPGO_SIZES, STATUSES as UPGO_STATUSES } from "./vocab.ts"
export type UpgoPhase = Phase
export type UpgoStatus = Status
export type UpgoSize = Size
export type UpgoPointerKey = PointerKey
export type UpgoPointers = Partial<Record<UpgoPointerKey, string[]>>

/** Project, item, trap and suggestion ids. */
export const isUpgoId = (v: unknown): v is string => typeof v === "string" && v.length <= 60 && SLUG.test(v)

/** A relative path to a .md file inside the project: no leading slash, drive, colon or dot-only segment. */
export const isUpgoDetailPath = (s: string) => !/^[\\/]/.test(s) && !s.includes(":") && /\.md$/i.test(s) && !s.split(/[\\/]/).some((seg) => /^[.\s]+$/.test(seg))

/** A `projectId:itemId` reference. */
export const isUpgoRef = (v: unknown): v is string => typeof v === "string" && v.split(":").length === 2 && v.split(":").every(isUpgoId)

export interface UpgoSection {
    n: number
    title: string
}

export interface UpgoTrap {
    id: string
    title: string
    body?: string
}

export interface UpgoItem {
    id: string
    section: number
    title: string
    body?: string
    phase: UpgoPhase
    status: UpgoStatus
    working?: true
    size?: UpgoSize
    scope?: string[]
    pointers?: UpgoPointers
    detail?: string
    related?: string[]
    created: string
    updated: string
    note?: string
}

export interface UpgoSuggestion {
    id: string
    title: string
    body?: string
    section?: number
    size?: UpgoSize
    related?: string[]
    created: string
}

/** An open now or next item in the project overview. */
export interface UpgoSummaryItem {
    id: string
    title: string
    working?: true
}

/** A recently finished item in the project overview. */
export interface UpgoRecentItem {
    id: string
    title: string
    updated: string
}

export interface UpgoProjectSummary {
    id: string
    path: string
    purpose?: string
    /** planned + partial items, any phase */
    open: number
    /** archived ones included */
    done: number
    working: number
    /** open items in phase maybe */
    maybe: number
    /** open items in phase now and next, file order */
    now: UpgoSummaryItem[]
    next: UpgoSummaryItem[]
    /** last 5 done items, newest first (archived ones not included) */
    recent: UpgoRecentItem[]
    error?: string
}

export interface UpgoProjectsResponse {
    projects: UpgoProjectSummary[]
}

export interface UpgoProject {
    id: string
    path: string
    purpose?: string
    sections: UpgoSection[]
    traps: UpgoTrap[]
    items: UpgoItem[]
    /** read-only, from goals-archive.json; ids may repeat live ones */
    archived: UpgoItem[]
    suggestions: UpgoSuggestion[]
    error?: string
}

/** GET /api/projects/:id/detail/:itemId */
export interface UpgoDetailResponse {
    /** the item's detail path as stored */
    path: string
    text: string
}

/** POST /api/projects/:id/rename */
export interface UpgoRenameRequest {
    to: string
}

export interface UpgoRenameResponse {
    id: string
    /** projects whose related refs now point at the new id */
    updated: string[]
    /** projects that still point at the old id, one line each; the rename itself went in */
    failed: string[]
}

/** DELETE /api/projects/:id: drops the project from the registry, its files stay. */
export interface UpgoForgetResponse {
    id: string
}

/** One suggestion back at its old index, for undo of a delete. */
export interface UpgoSuggestionRestore {
    at: number
    suggestion: UpgoSuggestion
}

/** POST /api/projects/:id/suggestions/restore, answers with the UpgoProject. */
export interface UpgoRestoreRequest {
    restore: UpgoSuggestionRestore[]
}

export const ITEM_CLEARABLE = ["body", "size", "scope", "pointers", "detail", "related", "note"] as const
export const SUGGESTION_CLEARABLE = ["body", "section", "size", "related"] as const

/** Optional item fields shared by add and edit. Lists must not be empty, clear them instead. */
export interface UpgoItemFields {
    body?: string
    phase?: UpgoPhase
    status?: UpgoStatus
    size?: UpgoSize
    note?: string
    /** slugs */
    scope?: string[]
    /** `projectId:itemId` refs */
    related?: string[]
    /** relative path to a .md file inside the project */
    detail?: string
    pointers?: UpgoPointers
}

/** id for one, ids for several at once, never both. */
export type UpgoOneOrMany = { id: string; ids?: never } | { ids: string[]; id?: never }

/** One change to a project, sent as the body of POST /api/projects/:id/ops. */
export type UpgoOp =
    | { op: "start" | "stop" | "reopen" | "delete"; id: string }
    | { op: "done"; id: string; note?: string }
    | { op: "drop"; id: string; reason: string }
    /** id picks the new item's slug instead of one made from the title. created: undo of a delete keeps the date. */
    | ({ op: "add"; title: string; section: number; id?: string; created?: string } & UpgoItemFields)
    /**
     * pointers merge per key: a given key replaces that key's list, the others stay. A field cannot be set and
     * cleared at once; to drop one pointer key, clear pointers, then set the rest in a second edit.
     */
    | ({ op: "edit"; id: string; title?: string; section?: number; clear?: (typeof ITEM_CLEARABLE)[number][] } & UpgoItemFields)
    /** Give one of before, after, up or down, or only section. */
    | { op: "move"; id: string; section?: number; before?: string; after?: string; up?: boolean; down?: boolean }
    | { op: "sectionAdd"; title: string; n?: number }
    | { op: "sectionRename"; n: number; title: string }
    | { op: "sectionMove"; n: number; before?: number }
    | { op: "sectionDelete"; n: number }
    /** id and at (its index) put a deleted trap back where it was, for undo. */
    | { op: "trapAdd"; title: string; body?: string; id?: string; at?: number }
    /** body "" clears it. */
    | { op: "trapEdit"; id: string; title?: string; body?: string }
    | { op: "trapDelete"; id: string }
    | { op: "purpose"; text: string }
    | { op: "purpose"; clear: true }
    /** force adds it even when upgo thinks it repeats a goal or suggestion. */
    | { op: "suggestionAdd"; title: string; body?: string; section?: number; size?: UpgoSize; related?: string[]; force?: boolean }
    | {
          op: "suggestionEdit"
          id: string
          title?: string
          body?: string
          section?: number
          size?: UpgoSize
          related?: string[]
          clear?: (typeof SUGGESTION_CLEARABLE)[number][]
      }
    | { op: "suggestionPromote"; id: string; section?: number; size?: UpgoSize; phase?: UpgoPhase }
    | ({ op: "suggestionDrop"; reason: string; section?: number } & UpgoOneOrMany)
    | ({ op: "suggestionDelete" } & UpgoOneOrMany)

export type UpgoOpName = UpgoOp["op"]
