import { describe, expect, it } from 'vitest'
import type { MessageView } from '@vercel/board'
import { NO_PROJECTORS, resolveSectionDisclosure, runThreadProjectors, sectionHasMessage, type ThreadProjector, type ThreadSection } from '../inspector/structured.ts'

function msg(id: string, overrides: Partial<MessageView> = {}): MessageView {
  return {
    id,
    channel: 'acme/web',
    text: '',
    re: id === '1' ? null : '1',
    replyTo: null,
    thread: 't1',
    labels: {},
    reactions: {},
    by: { actor: 'local:user:ada', principal: 'local:user:ada', profile: null },
    noSync: false,
    origin: null,
    from: null,
    createdAt: '2026-12-11T22:00:00Z',
    editedAt: null,
    deleted: false,
    undelivered: {},
    attachments: [],
    links: [],
    task: null,
    version: 1,
    revision: 1,
    author: { kind: 'person', handle: 'ada', name: 'Ada', avatar: null },
    blocks: [],
    ...overrides,
  } as MessageView
}

describe('opt-in thread projectors', () => {
  it('returns null when no projectors are registered (never guesses domain semantics)', () => {
    const root = msg('1', { text: 'Root' })
    const replies = [msg('2', { text: 'Reply' })]
    expect(runThreadProjectors({ root, replies, schemas: null }, NO_PROJECTORS)).toBeNull()
  })

  it('rejects a projector that silently drops a reply', () => {
    const root = msg('1', { text: 'Root' })
    const replies = [msg('2', { text: 'A' }), msg('3', { text: 'B' })]
    const lossy: ThreadProjector = () => ({
      sections: [{ id: 's1', label: 's1', summary: '', visible: [replies[0]!], notes: [], status: null }],
      ungrouped: [],
    })
    expect(runThreadProjectors({ root, replies, schemas: null }, [lossy])).toBeNull()
  })

  it('rejects a projection that moves an unread reply above the newFrom boundary', () => {
    const root = msg('1', { text: 'Root' })
    const a1 = msg('2', { text: 'A1' })
    const b1 = msg('3', { text: 'B1' })
    const a2 = msg('4', { text: 'A2' })
    const replies = [a1, b1, a2]
    const reordered: ThreadProjector = () => ({
      sections: [
        { id: 'A', label: 'A', summary: '', visible: [a1, a2], notes: [], status: null },
        { id: 'B', label: 'B', summary: '', visible: [b1], notes: [], status: null },
      ],
      ungrouped: [],
    })
    // Without newFrom, grouping is allowed; with newFrom='3' (B1), A2 is unread and moved before B1 -> rejected.
    expect(runThreadProjectors({ root, replies, schemas: null }, [reordered], null)).not.toBeNull()
    expect(runThreadProjectors({ root, replies, schemas: null }, [reordered], '3')).toBeNull()
  })

  it('preserves open sections across live updates and overrides explicit collapse for deep-links, unread, and active edits', () => {
    const m2 = msg('2', { text: 'Visible' })
    const m3 = msg('3', { text: 'Hidden note', noSync: true })
    const section: ThreadSection = {
      id: 'round-1',
      label: 'round 1',
      summary: 'Visible',
      visible: [m2],
      notes: [m3],
      status: null,
    }
    expect(sectionHasMessage(section, '3')).toEqual({ inSection: true, inNotes: true })

    // Previously opened section stays open even when a new section arrives (index 0 of 2)
    expect(
      resolveSectionDisclosure({
        section,
        index: 0,
        total: 2,
        explicitOpen: undefined,
        explicitNotesOpen: undefined,
        everOpened: true,
        newFrom: null,
        targetId: null,
        editingId: null,
      }),
    ).toEqual({ open: true, notesOpen: false })

    // Explicit collapse is overridden by a deep-link into notes
    expect(
      resolveSectionDisclosure({
        section,
        index: 0,
        total: 2,
        explicitOpen: false,
        explicitNotesOpen: false,
        everOpened: true,
        newFrom: null,
        targetId: '3',
        editingId: null,
      }),
    ).toEqual({ open: true, notesOpen: true })

    // Active editor forces section open so live updates never discard an edit draft
    expect(
      resolveSectionDisclosure({
        section,
        index: 0,
        total: 2,
        explicitOpen: false,
        explicitNotesOpen: undefined,
        everOpened: false,
        newFrom: null,
        targetId: null,
        editingId: '2',
      }),
    ).toEqual({ open: true, notesOpen: false })

    // Single section always stays open even if explicitOpen was false
    expect(
      resolveSectionDisclosure({
        section,
        index: 0,
        total: 1,
        explicitOpen: false,
        explicitNotesOpen: undefined,
        everOpened: false,
        newFrom: null,
        targetId: null,
        editingId: null,
      }),
    ).toEqual({ open: true, notesOpen: false })
  })
})
