import { Braces, ChevronDown, ChevronRight, Copy } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { BlockView, SchemaView } from '@vercel/board'
import * as board from './board.ts'
import { collectionCount, collectionPreview, escapedString, hasEscapes, inlineParts, isCollapsibleToken, jsonCopyText, readableStringParts, structuredString, tokenParts } from './json-value.ts'
import { Link } from './nav.tsx'
import { blockFields } from './store.ts'
import { nativeMenu } from './ui.tsx'

/**
 * Single-pass batched read-then-write intrinsic width fitter for an open block.
 * Measures hidden `max-content` candidates against each row's actual width so
 * collection previews and long tokens adapt to the pane without React re-renders.
 */
function fitBlock(root: HTMLElement) {
  const writes: Array<() => void> = []

  for (const row of root.querySelectorAll<HTMLElement>('[data-fit="collection"]')) {
    const width = row.clientWidth
    if (width === 0) continue
    const key = row.querySelector<HTMLElement>('.jv-key')
    const copy = row.querySelector<HTMLElement>('.jv-copy')
    // Reserve space for chevron (15px), key, copy button, and flex gaps (18px).
    const available = width - (key?.offsetWidth ?? 0) - (copy?.offsetWidth ?? 0) - 34
    let chosen = 'count'
    for (const cand of row.querySelectorAll<HTMLElement>('.jv-cand')) {
      if (cand.offsetWidth <= available) {
        chosen = cand.dataset.cand ?? 'count'
        break
      }
    }
    if (row.dataset.chosen !== chosen) {
      writes.push(() => { row.dataset.chosen = chosen })
    }
  }

  for (const row of root.querySelectorAll<HTMLElement>('[data-fit="token"]')) {
    const width = row.clientWidth
    if (width === 0) continue
    const key = row.querySelector<HTMLElement>('.jv-key')
    const copy = row.querySelector<HTMLElement>('.jv-copy')
    const measure = row.querySelector<HTMLElement>('.jv-token-measure')
    if (!measure) continue
    const available = width - (key?.offsetWidth ?? 0) - (copy?.offsetWidth ?? 0) - 16
    const overflow = measure.offsetWidth > available ? 'true' : 'false'
    if (row.dataset.overflow !== overflow) {
      writes.push(() => { row.dataset.overflow = overflow })
    }
  }

  for (const write of writes) write()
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
  const key = <span className="jv-key" title={description}>{label}: </span>
  const url = /^https?:\/\/\S+$/.test(value)
  const token = !modes.length && isCollapsibleToken(value)

  // Unbroken long tokens (paths, UUIDs, digests, URLs) measure their intrinsic width
  // against the row; when they overflow, they middle-truncate (elided prefix + preserved
  // suffix) with one persistent disclosure button so keyboard focus and copy never remount.
  if (token) {
    const { prefix, suffix } = tokenParts(value)
    return (
      <div
        className={expanded ? 'jv-row-block' : 'jv-row jv-token-row'}
        data-fit={expanded ? undefined : 'token'}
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
            <>
              <span className="jv-token-measure" aria-hidden="true">{value}</span>
              <span className="jv-token" title={value}>
                {url ? (
                  <a href={value} target="_blank" rel="noreferrer" className="jv-token-link">
                    <span className="jv-token-prefix">{prefix}</span>
                    <span className="jv-token-suffix">{suffix}</span>
                  </a>
                ) : (
                  <>
                    <span className="jv-token-prefix">{prefix}</span>
                    <span className="jv-token-suffix">{suffix}</span>
                  </>
                )}
              </span>
            </>
          )}
          <CopyValue value={value} />
        </div>
        {expanded && (
          <div className="jv-text">
            {url ? (
              <a href={value} target="_blank" rel="noreferrer">{value}</a>
            ) : (
              value
            )}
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
  const inline = useMemo(() => inlineParts(value, 180), [value])
  const preview = useMemo(() => collectionPreview(value), [value])
  const count = useMemo(() => collectionCount(value), [value])
  const hasKeysPreview = preview !== count
  const initialChosen = hasKeysPreview ? 'keys' : 'count'
  return (
    <div
      className="jv-collection"
      data-fit={!open && (inline || hasKeysPreview) ? 'collection' : undefined}
      data-chosen={!open ? initialChosen : undefined}
    >
      <div className="jv-head">
        <button type="button" className="jv-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? <ChevronDown size={11} strokeWidth={1.75} /> : <ChevronRight size={11} strokeWidth={1.75} />}
          <span className="jv-key" title={description}>{label}:</span>
          {!open && (
            <>
              {inline && (
                <span className="jv-inline jv-cand" data-cand="inline">
                  {inline.map((part, i) => <span key={i} className={`jv-${part.kind}`} title={part.title}>{part.text}</span>)}
                </span>
              )}
              {hasKeysPreview && (
                <span className="jv-preview faint jv-cand" data-cand="keys">{preview}</span>
              )}
              <span className="jv-preview faint jv-cand" data-cand="count">{count}</span>
            </>
          )}
        </button>
        <CopyValue value={value} />
      </div>
      {open && <Children value={value} ancestors={ancestors} />}
    </div>
  )
}

const PAGE_SIZE = 50

/** Read children only when disclosed, and mount one page at a time even for a wide array. */
function Children({ value, ancestors, fields }: { value: object; ancestors: readonly object[]; fields?: ReturnType<typeof blockFields> }) {
  const [limit, setLimit] = useState(PAGE_SIZE)
  const keys = useMemo(() => (fields || Array.isArray(value) ? [] : Object.keys(value)), [fields, value])
  const count = fields?.length ?? (Array.isArray(value) ? value.length : keys.length)
  const path = [...ancestors, value]
  const rows = []
  for (let i = 0; i < Math.min(limit, count); i++) {
    const field = fields?.[i]
    const name = field?.name ?? keys?.[i] ?? String(i)
    const label = Array.isArray(value) ? `[${i}]` : name
    const child = field ? field.value : (value as Record<string, unknown>)[name]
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
      <span className="jv-key" title={description}>{label}: </span>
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
  const rootRef = useRef<HTMLDivElement>(null)
  const id = `${block.schema}@${block.version}`
  useEffect(() => {
    if (registry && !schema) void board.findSchema(id)
  }, [registry, schema === undefined, id])

  useEffect(() => {
    if (!open || raw) return
    const el = rootRef.current
    if (!el) return
    let frame = 0
    const schedule = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        fitBlock(el)
      })
    }
    fitBlock(el)
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule)
    ro?.observe(el)
    const mo = typeof MutationObserver === 'undefined' ? null : new MutationObserver(schedule)
    mo?.observe(el, { childList: true, subtree: true })
    let alive = true
    void document.fonts?.ready.then(() => { if (alive) schedule() })
    return () => {
      alive = false
      ro?.disconnect()
      mo?.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [open, raw, block.data])

  return (
    <div ref={rootRef} className={open ? 'block' : 'block-closed'}>
      <div className="block-head">
        <button
          type="button"
          className="block-disclosure"
          aria-expanded={open}
          title={open ? 'Collapse block' : 'Expand block'}
          onClick={() => setOpen(!open)}
        >
          {open ? <ChevronDown size={12} strokeWidth={1.75} /> : <ChevronRight size={12} strokeWidth={1.75} />}
          <span className="block-schema">
            {block.schema}
            <span className="faint">@{block.version}</span>
          </span>
          {!open && <span className="block-preview faint">{collectionPreview(block.data)}</span>}
        </button>
        {open && (
          <>
            <Link to={`/settings/schemas/${id}`} className="block-schema-link faint" title={schema?.description ?? `Schema ${id}`}>
              schema
            </Link>
            {registry && !schema && <span className="faint">unknown schema</span>}
            <span className="spacer" />
            <CopyValue value={block.data} />
            <button
              type="button"
              className={`tool${raw ? ' on' : ''}`}
              aria-pressed={raw}
              title={raw ? 'Show structured view' : 'Show raw JSON'}
              onClick={() => setRaw(!raw)}
            >
              <Braces size={13} strokeWidth={1.75} />
            </button>
          </>
        )}
      </div>
      {open &&
        (raw ? (
          <pre className="block-raw" {...nativeMenu}>
            {jsonCopyText(block.data) ?? 'JSON view unavailable'}
          </pre>
        ) : (
          <Children value={block.data} ancestors={[]} fields={blockFields(block, schema)} />
        ))}
    </div>
  )
}
