const UUID_RE = /^([a-z][a-z0-9_-]{0,16}-)?([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PREFIXED_DIGEST_RE = /^(sha256:|sha512:|md5:)([0-9a-f]{12,128})$/i
const HEX_DIGEST_RE = /^(?=.*[a-f])[0-9a-f]{12,128}$/i

/**
 * Shorten opaque machine identifiers for compact inline collection previews
 * (UUIDs, prefixed digests, or hex hashes containing a-f) with a visible
 * ellipsis while leaving decimal numbers/timestamps untouched.
 */
export function shortToken(value: string): { shown: string; shortened: boolean } {
  const uuid = UUID_RE.exec(value)
  if (uuid) return { shown: `${uuid[1] ?? ''}${uuid[2]}…`, shortened: true }
  const prefixed = PREFIXED_DIGEST_RE.exec(value)
  if (prefixed) return { shown: `${prefixed[1]}${prefixed[2]!.slice(0, 7)}…`, shortened: true }
  if (HEX_DIGEST_RE.test(value)) return { shown: `${value.slice(0, 7)}…`, shortened: true }
  return { shown: value, shortened: false }
}

/**
 * True when a non-JSON string is a single unbroken non-whitespace, non-control
 * token (such as a file path, URL, UUID, digest, or URI) suited to middle
 * truncation when it overflows its row.
 */
export function isCollapsibleToken(value: string): boolean {
  return value.length > 32 && !/[\s\p{Cc}\u2028\u2029]/u.test(value)
}

/**
 * Split a collapsible token on Unicode code-point boundaries into an elidable
 * prefix and preserved suffix without allocating a code-point array for the
 * whole string.
 */
export function tokenParts(value: string): { prefix: string; suffix: string } {
  // For tokens >= 60 UTF-16 code units, 20 code points is always <= floor(codePoints / 3),
  // so we only ever need to scan at most 20 code points backward from the end.
  let target = 20
  if (value.length < 60) {
    let codePoints = 0
    for (let i = 0; i < value.length; i++) {
      const c = value.charCodeAt(i)
      if (c >= 0xd800 && c <= 0xdbff && i + 1 < value.length) {
        const next = value.charCodeAt(i + 1)
        if (next >= 0xdc00 && next <= 0xdfff) i++
      }
      codePoints++
    }
    target = Math.min(20, Math.floor(codePoints / 3))
  }
  let idx = value.length
  for (let count = 0; count < target && idx > 0; count++) {
    idx--
    const c = value.charCodeAt(idx)
    if (c >= 0xdc00 && c <= 0xdfff && idx > 0) {
      const prev = value.charCodeAt(idx - 1)
      if (prev >= 0xd800 && prev <= 0xdbff) idx--
    }
  }
  return { prefix: value.slice(0, idx), suffix: value.slice(idx) }
}

// Match JSON string literals (skipped) or numeric tokens.
const JSON_TOKEN_RE = /"(?:\\.|[^"\\])*"|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g

function hasLossyNumber(text: string): boolean {
  JSON_TOKEN_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = JSON_TOKEN_RE.exec(text)) !== null) {
    const raw = match[1]
    if (!raw) continue
    const n = Number(raw)
    // Reject non-finite numbers, -0, unsafe integers (covering plain, `.0`, and
    // exponential forms), and nonzero literals that underflow to 0.
    if (!Number.isFinite(n) || Object.is(n, -0)) return true
    if (Number.isInteger(n) && !Number.isSafeInteger(n)) return true
    if (n === 0 && /[1-9]/.test(raw.split(/[eE]/, 1)[0]!)) return true
    // Reject fractional literals that lose precision on round-trip (e.g. 9007199254740991.9 or 1.00000000000000001).
    if (/[.eE]/.test(raw) && !raw.startsWith('-0') && n !== 0) {
      const [mantissa, expStr] = raw.split(/[eE]/)
      const sigDigits = mantissa!.replace(/^-/, '').replace('.', '').replace(/^0+/, '').replace(/0+$/, '')
      if (sigDigits.length > 15 && (!expStr || Math.abs(Number(expStr)) < 308)) {
        // Only check precision loss when the literal carries >15 significant digits;
        // 15 or fewer significant decimal digits always round-trip in IEEE-754 double.
        const reparsed = n.toPrecision(Math.min(sigDigits.length, 21))
        const reparsedSig = reparsed.split(/[eE]/)[0]!.replace(/^-/, '').replace('.', '').replace(/^0+/, '').replace(/0+$/, '')
        if (reparsedSig !== sigDigits) return true
      }
    }
  }
  return false
}

/**
 * Only complete object and array JSON documents whose numbers survive IEEE-754
 * parsing without precision loss qualify. Scalar-looking strings and documents
 * with unsafe integers, underflow, or non-finite numbers stay strings.
 */
export function structuredString(value: string): object | null {
  if (value.length > 512_000) return null
  const text = value.trim()
  if (!text.startsWith('{') && !text.startsWith('[')) return null
  try {
    if (hasLossyNumber(text)) return null
    const parsed: unknown = JSON.parse(text)
    return parsed !== null && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

export const hasEscapes = (value: string) => /["\\\p{Cc}\u2028\u2029]/u.test(value)

function stringCanGroup(value: string): boolean {
  return value.length <= 80 && !/[\p{Cc}\u2028\u2029]/u.test(value) && structuredString(value) === null
}

export function escapedString(value: string): string {
  // JSON.stringify leaves C1 controls and Unicode line separators in the literal.
  return JSON.stringify(value).replace(/[\p{Cc}\u2028\u2029]/gu, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
}

type StringPart = { kind: 'text'; text: string } | { kind: 'control'; text: string; original: string }

/** Normalize line breaks for display only. Copy always uses the original string. */
export function readableStringParts(value: string): StringPart[] {
  const text = value.replace(/\r\n|[\u2028\u2029]/g, '\n')
  const parts: StringPart[] = []
  let start = 0
  for (const match of text.matchAll(/[\p{Cc}]/gu)) {
    const c = match[0]
    if (c === '\n' || c === '\t') continue
    if (match.index > start) parts.push({ kind: 'text', text: text.slice(start, match.index) })
    const code = c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')
    const label = c === '\r' ? 'CR' : c === '\b' ? 'BS' : c === '\x1b' ? 'ESC' : `U+${code}`
    parts.push({ kind: 'control', text: label, original: c })
    start = match.index + 1
  }
  if (start < text.length) parts.push({ kind: 'text', text: text.slice(start) })
  return parts
}

function keysPreview(keys: readonly string[]): string | null {
  if (!keys.length) return null
  for (let n = Math.min(6, keys.length); n > 0; n--) {
    const names = keys.slice(0, n).join(', ')
    if (names.length <= 48) return `{ ${names}${n < keys.length ? ', …' : ''} }`
  }
  return null
}

function countLabel(isArray: boolean, length: number): string {
  if (isArray) return length === 1 ? '[ 1 item ]' : `[ ${length} items ]`
  if (!length) return '{}'
  return length === 1 ? '{ 1 field }' : `{ ${length} fields }`
}

/** Cheap summary for collapsed prose footnotes (never traverses field values). */
export function collectionPreview(value: object): string {
  if (Array.isArray(value)) return countLabel(true, value.length)
  const keys = Object.keys(value)
  return keysPreview(keys) ?? countLabel(false, keys.length)
}

export type InlinePart = {
  kind: 'key' | 'string' | 'number' | 'boolean' | 'null' | 'punct'
  text: string
  title?: string
}

export type CollectionSummary = {
  inline: InlinePart[] | null
  keys: string | null
  count: string
}

/** Single-pass summary for closed collection rows: shares top-level key enumeration. */
export function collectionSummary(value: object, maxChars = 180): CollectionSummary {
  const isArray = Array.isArray(value)
  const keys = isArray ? null : Object.keys(value)
  const count = countLabel(isArray, isArray ? value.length : keys!.length)
  const keysText = keys ? keysPreview(keys) : null
  const inline = inlineParts(value, maxChars)
  return { inline, keys: keysText, count }
}

/** Keep the preview bounded even when the closed collection contains large subtrees. */
export function inlineParts(value: unknown, maxChars = 480): InlinePart[] | null {
  const parts: InlinePart[] = []
  let remaining = 24
  function add(kind: InlinePart['kind'], text: string, title?: string): boolean {
    maxChars -= text.length
    if (maxChars < 0) return false
    parts.push({ kind, text, ...(title ? { title } : {}) })
    return true
  }
  function visit(v: unknown, depth: number): boolean {
    if (--remaining < 0 || depth > 3) return false
    if (typeof v === 'string') {
      if (!stringCanGroup(v)) return false
      const { shortened, shown } = shortToken(v)
      return add('string', JSON.stringify(shown), shortened ? v : undefined)
    }
    if (v === null) return add('null', 'null')
    if (typeof v === 'boolean') return add('boolean', String(v))
    if (typeof v === 'number') return Number.isFinite(v) && !Object.is(v, -0) && add('number', String(v))
    if (typeof v !== 'object') return false

    const array = Array.isArray(v)
    if (array && v.length > 6) return false
    if (!array && !isPlainObject(v)) return false
    const keys = Object.keys(v)
    if (keys.length > 6 || (array && keys.length !== v.length)) return false
    if (!add('punct', array ? '[' : '{ ')) return false
    for (const [i, key] of keys.entries()) {
      if (i && !add('punct', ', ')) return false
      if (array ? key !== String(i) : !add('key', `${key}: `)) return false
      const field = Object.getOwnPropertyDescriptor(v, key)
      if (!field || !('value' in field) || !visit(field.value, depth + 1)) return false
    }
    return add('punct', array ? ']' : ' }')
  }
  return visit(value, 0) ? parts : null
}

function isPlainObject(value: object): boolean {
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/** JSON.stringify silently drops fields, fills holes, and coerces some numbers. Refuse those copies. */
export function jsonCopyText(value: unknown): string | null {
  const ancestors = new Set<object>()
  function supported(v: unknown): boolean {
    if (v === null || typeof v === 'string' || typeof v === 'boolean') return true
    if (typeof v === 'number') return Number.isFinite(v) && !Object.is(v, -0)
    if (typeof v !== 'object' || ancestors.has(v) || ancestors.size >= 512) return false
    const array = Array.isArray(v)
    if (array ? Object.getPrototypeOf(v) !== Array.prototype : !isPlainObject(v)) return false
    const keys = Reflect.ownKeys(v)
    if (array && keys.length !== v.length + 1) return false
    ancestors.add(v)
    for (const [i, key] of keys.entries()) {
      if (array && key === 'length') continue
      if (typeof key !== 'string' || (array && key !== String(i))) return false
      const field = Object.getOwnPropertyDescriptor(v, key)
      if (!field?.enumerable || !('value' in field) || !supported(field.value)) return false
    }
    ancestors.delete(v)
    return true
  }
  try {
    return supported(value) ? JSON.stringify(value, null, 2) : null
  } catch {
    return null
  }
}
