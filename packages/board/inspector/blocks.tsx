import { Braces, ChevronDown, ChevronRight, Copy } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { BlockView, SchemaView } from '@vercel/board'
import * as board from './board.ts'
import { collectionPreview, collectionSummary, escapedString, hasEscapes, isCollapsibleToken, jsonCopyText, readableStringParts, structuredString, tokenParts } from './json-value.ts'
import { Link } from './nav.tsx'
import { blockFieldMeta } from './store.ts'
import { nativeMenu } from './ui.tsx'

/**
 * Page-shared ResizeObserver for intrinsic-width fitting across all open blocks.
 *
 * Each registered slot is a flex-1 CSS box whose actual width CSS already computed
 * (no magic pixel subtractions). One rAF batches every dirty slot's DOM reads
 * before any DOM writes across the whole page, avoiding cross-block layout thrash.
 */
type FitKind = 'collection' | 'token'
const fitKinds = new Map<HTMLElement, FitKind>()
const dirtySlots = new Set<HTMLElement>()
let fitObserver: ResizeObserver | null = null
let fitFrame = 0
let fontsWired = false

function flushFit() {
  fitFrame = 0
  const writes: Array<() => void> = []

  for (const slot of dirtySlots) {
    const kind = fitKinds.get(slot)
    if (!kind || !slot.isConnected) continue
    const available = slot.getBoundingClientRect().width
    if (available <= 0) continue

    if (kind === 'collection') {
      const cands = slot.querySelectorAll<HTMLElement>(':scope > .jv-cand')
      if (cands.length === 0) continue
      let chosen = cands[cands.length - 1]!
      for (const cand of cands) {
        if (cand.getBoundingClientRect().width <= available + 0.5) {
          chosen = cand
          break
        }
      }
      if (!chosen.hasAttribute('data-selected')) {
        writes.push(() => {
          for (const cand of cands) {
            if (cand === chosen) cand.setAttribute('data-selected', '')
            else cand.removeAttribute('data-selected')
          }
        })
      }
    } else {
      const row = slot.closest<HTMLElement>('.jv-token-row')
      const prefix = slot.querySelector<HTMLElement>('.jv-token-prefix')
      const suffix = slot.querySelector<HTMLElement>('.jv-token-suffix')
      if (!row || !prefix || !suffix) continue
      // Measure natural width from the rendered prefix (scrollWidth) + suffix (scrollWidth) without a duplicate hidden text node.
      const natural = prefix.scrollWidth + suffix.scrollWidth
      // Keep hysteresis-free width: when the chevron is currently shown, add its reserved width back.
      const reveal = row.querySelector<HTMLElement>('.jv-token-reveal')
      const chevronSpace = row.dataset.overflow === 'true' && reveal ? reveal.getBoundingClientRect().width + 4 : 0
      const overflow = natural > available + chevronSpace + 0.5 ? 'true' : 'false'
      if (row.dataset.overflow !== overflow) {
        writes.push(() => {
          if (overflow === 'false' && reveal && document.activeElement === reveal) {
            row.querySelector<HTMLElement>('.jv-copy')?.focus()
          }
          row.dataset.overflow = overflow
        })
      }
    }
  }

  dirtySlots.clear()
  for (const write of writes) write()
}

function scheduleFit(slot: HTMLElement) {
  dirtySlots.add(slot)
  if (fitFrame !== 0) return
  if (typeof requestAnimationFrame === 'undefined') return
  fitFrame = requestAnimationFrame(flushFit)
}

function getFitObserver(): ResizeObserver | null {
  if (typeof ResizeObserver === 'undefined') return null
  if (!fitObserver) {
    fitObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (fitKinds.has(entry.target as HTMLElement)) {
          scheduleFit(entry.target as HTMLElement)
        }
      }
    })
  }
  if (!fontsWired && typeof document !== 'undefined' && document.fonts?.ready) {
    fontsWired = true
    void document.fonts.ready.then(() => {
      for (const slot of fitKinds.keys()) scheduleFit(slot)
    })
  }
  return fitObserver
}

function useFitSlot(kind: FitKind, active: boolean) {
  const current = useRef<HTMLElement | null>(null)
  return useCallback(
    (el: HTMLElement | null) => {
      const prev = current.current
      if (prev && prev !== el) {
        fitObserver?.unobserve(prev)
        fitKinds.delete(prev)
        dirtySlots.delete(prev)
      }
      current.current = active ? el : null
      if (active && el) {
        fitKinds.set(el, kind)
        getFitObserver()?.observe(el)
        scheduleFit(el)
      }
    },
    [kind, active],
  )
}

function CopyValue({ value }: { value: string | object }) {
  const label = typeof value === 'string' ? 'Copy string' : 'Copy JSON'
  const [feedback, setFeedback] = useState('')
  const request = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => {
    setFeedback('')
    return () => {
      request.current++
      clearTimeout(timer.current)
    }
  }, [value])

  async function copy() {
    const id = ++request.current
    clearTimeout(timer.current)
    const text = typeof value === 'string' ? value : jsonCopyText(value)
    let result = 'Copy unavailable'
    if (text !== null) {
      try {
        await navigator.clipboard.writeText(text)
        result = 'Copied'
      } catch {
        // Clipboard access can be denied even when the API is present.
      }
    }
    if (request.current !== id) return
    setFeedback(result)
    timer.current = setTimeout(() => setFeedback(''), 2000)
  }

  return (
    <button type="button" className="jv-copy" onClick={copy} title={label} aria-label={label}>
      <Copy size={12} strokeWidth={1.75} />
      <span role="status">{feedback}</span>
    </button>
  )
}

type Row = { label: string; description?: string; ancestors: readonly object[] }
type Mode = 'json' | 'text' | 'escaped'

function StringRow({ label, description, value, ancestors }: Row & { value: string }) {
  const parsed = useMemo(() => structuredString(value), [value])
  const [choice, setChoice] = useState<Mode | undefined>()
  const [expanded, setExpanded] = useState(false)
  const modes: Mode[] = parsed ? ['json', 'text', 'escaped'] : hasEscapes(value) ? ['text', 'escaped'] : []
  const mode = choice && modes.includes(choice) ? choice : modes[0] ?? 'text'
  const key = <span className="jv-key" title={description || label}>{label}: </span>
  const url = /^https?:\/\/\S+$/.test(value)
  const token = !modes.length && isCollapsibleToken(value)
  const tokenSlotRef = useFitSlot('token', token && !expanded)

  if (token) {
    const parts = !expanded ? tokenParts(value) : null
    const tokenContent = parts && (
      <>
        <span className="jv-token-prefix">{parts.prefix}</span>
        <span className="jv-token-suffix">{parts.suffix}</span>
      </>
    )
    return (
      <div
        className={expanded ? 'jv-row-block' : 'jv-row jv-token-row'}
        data-overflow={expanded ? undefined : 'true'}
      >
        <div className={expanded ? 'jv-head' : 'jv-token-head'}>
          <button
            type="button"
            className="jv-token-reveal"
            aria-expanded={expanded}
            aria-label={expanded ? 'Collapse string' : 'Show full string'}
            title={expanded ? 'Collapse string' : 'Show full string'}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? <ChevronDown size={11} strokeWidth={1.75} /> : <ChevronRight size={11} strokeWidth={1.75} />}
          </button>
          {key}
          {!expanded && (
            <span ref={tokenSlotRef} className="jv-fit jv-token" title={value}>
              {url ? (
                <a href={value} target="_blank" rel="noreferrer" className="jv-token-link">{tokenContent}</a>
              ) : tokenContent}
            </span>
          )}
          <CopyValue value={value} />
        </div>
        {expanded && (
          <div className="jv-text">
            {url ? <a href={value} target="_blank" rel="noreferrer">{value}</a> : value}
          </div>
        )}
      </div>
    )
  }

  if (!modes.length && value.length <= 80) {
    return (
      <div className="jv-row">
        {key}
        {url ? (
          <a href={value} target="_blank" rel="noreferrer">{value}</a>
        ) : (
          <span className="jv-string">{value || '""'}</span>
        )}
        <CopyValue value={value} />
      </div>
    )
  }

  return (
    <div className="jv-row-block">
      <div className="jv-head">
        {key}
        {parsed && <span className="jv-badge">JSON string</span>}
        {modes.length > 0 && (
          <span className="jv-modes" role="group" aria-label="String display">
            {modes.map((name) => (
              <button type="button" key={name} aria-pressed={mode === name} onClick={() => setChoice(name)}>{name}</button>
            ))}
          </span>
        )}
        <CopyValue value={value} />
      </div>
      {mode === 'json' && parsed ? <Children value={parsed} ancestors={ancestors} /> : <StringText value={value} escaped={mode === 'escaped'} />}
    </div>
  )
}

function StringText({ value, escaped }: { value: string; escaped: boolean }) {
  const [expanded, setExpanded] = useState(false)
  const text = escaped ? escapedString(value) : value
  const breaks = /\r?\n|[\u2028\u2029]/
  const clamp = text.length > 360 || text.split(breaks, 6).length > 5
  const display = clamp && !expanded ? text.slice(0, 320).split(breaks, 5).join('\n') + '…' : text
  return (
    <>
      <div className="jv-text">
        {escaped ? display : readableStringParts(display).map((part, i) => part.kind === 'text' ? part.text : (
          <span key={i} className="jv-control" title={`Control character ${escapedString(part.original)}`}>{part.text}</span>
        ))}
      </div>
      {clamp && (
        <button type="button" className="jv-more faint" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Show less' : `Show all (${value.length} chars)`}
        </button>
      )}
    </>
  )
}

function CollectionRow({ label, description, value, ancestors }: Row & { value: object }) {
  const [open, setOpen] = useState(false)
  const summary = useMemo(() => (open ? null : collectionSummary(value, 180)), [open, value])
  const hasMultiple = Boolean(summary && (summary.inline || summary.keys))
  const slotRef = useFitSlot('collection', !open && hasMultiple)

  return (
    <div className="jv-collection">
      <div className="jv-head">
        <button type="button" className="jv-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? <ChevronDown size={11} strokeWidth={1.75} /> : <ChevronRight size={11} strokeWidth={1.75} />}
          <span className="jv-key" title={description || label}>{label}:</span>
          {!open && summary && (
            hasMultiple ? (
              <span ref={slotRef} className="jv-fit jv-fit-cands">
                {summary.inline && (
                  <span className="jv-cand jv-inline">
                    {summary.inline.map((part, i) => <span key={i} className={`jv-${part.kind}`} title={part.title}>{part.text}</span>)}
                  </span>
                )}
                {summary.keys && (
                  <span className="jv-cand jv-preview faint" data-selected="">{summary.keys}</span>
                )}
                <span className="jv-cand jv-preview faint" data-selected={summary.keys ? undefined : ''}>{summary.count}</span>
              </span>
            ) : (
              <span className="jv-preview faint">{summary.count}</span>
            )
          )}
        </button>
        <CopyValue value={value} />
      </div>
      {open && <Children value={value} ancestors={ancestors} />}
    </div>
  )
}

const PAGE_SIZE = 50

/** Read children only when disclosed, and mount one page at a time even for a wide object or array. */
function Children({ value, ancestors, fields }: { value: object; ancestors: readonly object[]; fields?: ReturnType<typeof blockFieldMeta> }) {
  const [limit, setLimit] = useState(PAGE_SIZE)
  const keys = useMemo(() => (fields || Array.isArray(value) ? [] : Object.keys(value)), [fields, value])
  const count = fields?.length ?? (Array.isArray(value) ? value.length : keys.length)
  const path = [...ancestors, value]
  const rows = []
  for (let i = 0; i < Math.min(limit, count); i++) {
    const field = fields?.[i]
    const name = field?.name ?? keys?.[i] ?? String(i)
    const label = Array.isArray(value) ? `[${i}]` : name
    const child = (value as Record<string, unknown>)[name]
    rows.push(<PropertyRow key={name} label={label} description={field?.description} value={child} ancestors={path} />)
  }
  return (
    <div className={fields ? 'jv-tree' : 'jv-children'} {...nativeMenu}>
      {count ? rows : <span className="faint">{fields ? 'No fields' : Array.isArray(value) ? '[]' : '{}'}</span>}
      {count > limit && (
        <button type="button" className="jv-more faint" onClick={() => setLimit(limit + PAGE_SIZE)}>Show more ({count - limit} left)</button>
      )}
    </div>
  )
}

function PropertyRow({ value, ...row }: Row & { value: unknown }) {
  const { ancestors, label, description } = row
  let text: string
  if (value !== null && typeof value === 'object' && ancestors.includes(value)) text = 'Circular reference'
  else if (ancestors.length > 32) text = 'Depth limit reached'
  else if (value !== null && typeof value === 'object') return <CollectionRow {...row} value={value} />
  else if (typeof value === 'string') return <StringRow {...row} value={value} />
  else if (Object.is(value, -0)) text = '-0'
  else if (typeof value === 'bigint') text = `${value}n`
  else text = String(value)
  const kind = typeof value === 'boolean' || typeof value === 'number' ? typeof value : 'null'
  return (
    <div className="jv-row">
      <span className="jv-key" title={description || label}>{label}: </span>
      <span className={`jv-${kind}`}>{text}</span>
    </div>
  )
}

/**
 * One block. `schema` is its registered version: undefined when the registry doesn't hold it (the
 * page shows the data as it is), and `registry` says whether the registry has been read at all.
 * `collapsedByDefault` keeps blocks as quiet one-line footnotes when a message already carries prose.
 */
export function BlockCard({
  block,
  schema,
  registry,
  collapsedByDefault = true,
}: {
  block: BlockView
  schema: SchemaView | undefined
  registry: boolean
  collapsedByDefault?: boolean
}) {
  const [open, setOpen] = useState(!collapsedByDefault)
  const [raw, setRaw] = useState(false)
  const id = `${block.schema}@${block.version}`
  useEffect(() => {
    if (registry && !schema) void board.findSchema(id)
  }, [registry, schema === undefined, id])

  return (
    <div className={open ? 'block' : 'block-closed'}>
      <div className="block-head">
        <button
          type="button"
          className="block-disclosure"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          title={open ? 'Collapse block' : 'Expand block'}
        >
          {open ? <ChevronDown size={12} strokeWidth={1.75} /> : <ChevronRight size={12} strokeWidth={1.75} />}
          <span className="block-schema">{block.schema}</span>
          {!open && <span className="block-preview faint">{collectionPreview(block.data)}</span>}
        </button>
        {open && (
          <>
            <Link to={`/settings/schemas/${encodeURIComponent(id)}`} className="block-schema-link faint" title={schema?.description ?? id}>
              schema
            </Link>
            <span className="spacer" />
            <CopyValue value={block.data} />
            <button
              type="button"
              className={`tool${raw ? ' on' : ''}`}
              title={raw ? 'Structured view' : 'Raw JSON'}
              aria-pressed={raw}
              onClick={() => setRaw(!raw)}
            >
              <Braces size={12} strokeWidth={1.75} />
            </button>
          </>
        )}
      </div>
      {open && (
        raw ? (
          <pre className="json">{jsonCopyText(block.data) ?? 'JSON view unavailable'}</pre>
        ) : (
          <Children value={block.data} ancestors={[]} fields={blockFieldMeta(block, schema)} />
        )
      )}
    </div>
  )
}
