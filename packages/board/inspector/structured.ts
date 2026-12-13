import type { MessageView, SchemaView } from '@vercel/board'

/**
 * Data-first thread projection contract for the Board inspector.
 *
 * A projector is a pure function `(input) => ThreadViewModel | null` passed by
 * an embedding app via `<App projectors={[...]} />`. The inspector owns all
 * layout and styling, keeps the raw flat log one click away, and never guesses
 * application-specific semantics by default.
 */
export type ProjectionTone = 'ok' | 'warn' | 'bad' | 'plain'

export type ProjectedFact = {
  /** Short key shown in the `.thread-facts` definition list (e.g. "Checks"). */
  label: string
  /** Concise value string. */
  value: string
  tone?: ProjectionTone
}

export type ProjectedDiagnostic = {
  /** Message ID where the anomaly was observed. */
  messageId: string
  /** Short human-readable diagnostic. */
  detail: string
  tone?: 'warn' | 'bad'
}

export type ThreadSection = {
  /** Stable identifier for folding/state (e.g. "commit:e4f5a6b"). */
  id: string
  /** Concise human-readable section heading (e.g. "commit e4f5a6b", "round 1"). */
  label: string
  /** Optional abbreviated identifier shown faint beside an ordinal label. */
  token?: string
  /** Short summary shown when the section is collapsed. */
  summary: string
  /** Primary visible replies in this section. */
  visible: MessageView[]
  /** Optional internal/secondary replies folded behind a quiet toggle. */
  notes: MessageView[]
  /** Optional inline status supplied by the projector. */
  status: { label: string; tone: ProjectionTone } | null
}

export type ThreadViewModel = {
  /** Optional header facts rendered in `.thread-facts` directly under `<Header>` / `TaskCard`. */
  facts?: readonly ProjectedFact[]
  /** Optional diagnostics surfaced quietly in `.thread-facts`. */
  diagnostics?: readonly ProjectedDiagnostic[]
  /** Ordered reply sections (oldest first, matching the log). */
  sections: ThreadSection[]
  /** Replies before any section started. */
  ungrouped: MessageView[]
}

export type ThreadProjectorInput = {
  root: MessageView
  replies: readonly MessageView[]
  schemas: readonly SchemaView[] | null
}

/** A pure thread projector; return `null` to decline and let the next projector handle the thread. */
export type ThreadProjector = (input: ThreadProjectorInput) => ThreadViewModel | null

export const NO_PROJECTORS: readonly ThreadProjector[] = Object.freeze([])

/**
 * Run opt-in projectors in order, returning the first non-null projection.
 *
 * Safety invariants enforced before accepting a projection:
 * 1. Every reply in `input.replies` must appear in the projection (no silent drops).
 * 2. If `newFrom` is set, the projected order must not place an unread reply before
 *    the `newFrom` boundary (preserving chronological unread semantics).
 */
export function runThreadProjectors(
  input: ThreadProjectorInput,
  projectors: readonly ThreadProjector[] = NO_PROJECTORS,
  newFrom: string | null = null,
): ThreadViewModel | null {
  if (projectors.length === 0) return null
  for (const project of projectors) {
    const result = project(input)
    if (!result) continue
    if (!isLosslessProjection(input.replies, result)) continue
    if (newFrom !== null && !preservesUnreadBoundary(input.replies, result, newFrom)) continue
    return result
  }
  return null
}

function projectedMessageIds(vm: ThreadViewModel): string[] {
  const ids: string[] = []
  for (const m of vm.ungrouped) ids.push(m.id)
  for (const section of vm.sections) {
    for (const m of section.visible) ids.push(m.id)
    for (const m of section.notes) ids.push(m.id)
  }
  return ids
}

/** Reject a projection that silently omits any reply from the board. */
function isLosslessProjection(replies: readonly MessageView[], vm: ThreadViewModel): boolean {
  const projected = new Set(projectedMessageIds(vm))
  for (const r of replies) {
    if (!projected.has(r.id)) return false
  }
  return true
}

/**
 * Reject a projection that moves an unread reply (index >= unreadStart in the
 * chronological log) before `newFrom` in rendered order.
 */
function preservesUnreadBoundary(replies: readonly MessageView[], vm: ThreadViewModel, newFrom: string): boolean {
  const unreadStart = replies.findIndex((r) => r.id === newFrom)
  if (unreadStart === -1) return true
  const unreadIds = new Set(replies.slice(unreadStart).map((r) => r.id))
  const rendered = projectedMessageIds(vm)
  const renderedNewIdx = rendered.indexOf(newFrom)
  if (renderedNewIdx === -1) return false
  for (let i = 0; i < renderedNewIdx; i += 1) {
    if (unreadIds.has(rendered[i]!)) return false
  }
  return true
}

/** True when a section contains `messageId` (either in `visible` or in `notes`). */
export function sectionHasMessage(section: ThreadSection, messageId: string | null | undefined): { inSection: boolean; inNotes: boolean } {
  if (!messageId) return { inSection: false, inNotes: false }
  if (section.visible.some((m) => m.id === messageId)) return { inSection: true, inNotes: false }
  if (section.notes.some((m) => m.id === messageId)) return { inSection: true, inNotes: true }
  return { inSection: false, inNotes: false }
}

export type DisclosureInput = {
  section: ThreadSection
  index: number
  total: number
  explicitOpen: boolean | undefined
  explicitNotesOpen: boolean | undefined
  everOpened: boolean
  newFrom: string | null
  targetId: string | null
  editingId: string | null
}

/**
 * Pure disclosure decision for a section and its folded notes:
 * - A single section always stays open.
 * - Active editing (`editingId`), an explicit deep-link (`targetId`), or an unread
 *   marker (`newFrom`) always forces the containing section (and notes) open—even if
 *   previously collapsed.
 * - Any section already opened once stays open when a newer section arrives so live
 *   updates never collapse what someone is reading or editing.
 */
export function resolveSectionDisclosure(input: DisclosureInput): { open: boolean; notesOpen: boolean } {
  const singleSection = input.total === 1
  const newHit = sectionHasMessage(input.section, input.newFrom)
  const targetHit = sectionHasMessage(input.section, input.targetId)
  const editHit = sectionHasMessage(input.section, input.editingId)

  const mustOpen = singleSection || newHit.inSection || targetHit.inSection || editHit.inSection
  const mustOpenNotes = newHit.inNotes || targetHit.inNotes || editHit.inNotes

  const open = mustOpen ? true : (input.explicitOpen ?? (input.everOpened || input.index === input.total - 1))
  const notesOpen = mustOpenNotes ? true : (input.explicitNotesOpen ?? false)
  return { open, notesOpen }
}
