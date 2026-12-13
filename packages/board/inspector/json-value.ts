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
 * True when a string is a single unbroken non-whitespace, non-control token
 * (such as a file path, URL, UUID, digest, or URI) that benefits from
 * middle-truncation (prefix + preserved suffix) when collapsed.
 */
export function isCollapsibleToken(value: string): boolean {
  return value.length > 32 && !/[\s\p{Cc}\u2028\u2029]/u.test(value) && structuredString(value) === null
}

/** Split a collapsible token into an elidable prefix and a preserved suffix (up to 24 chars, at most 1/3 of length). */
export function tokenParts(value: string): { prefix: string; suffix: string } {
  const suffixSize = Math.min(24, Math.floor(value.length / 3))
  return {
    prefix: value.slice(0, -suffixSize),
    suffix: value.slice(-suffixSize),
  }
}

// Match JSON integers outside quoted strings to detect numbers exceeding IEEE-754 safe integer precision.
const JSON_TOKEN_RE = /"(?:\\.|[^"\\])*"|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g

function hasLossyInteger(text: string): boolean {
  JSON_TOKEN_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = JSON_TOKEN_RE.exec(text)) !== null) {
    const num = match[1]
    if (!num || num.includes('.') || num.includes('e') || num.includes('E')) continue
    if (num.length >= 16) {
      try {
        const parsed = BigInt(num)
        if (parsed > BigInt(Number.MAX_SAFE_INTEGER) || parsed < BigInt(Number.MIN_SAFE_INTEGER)) {
          return true
        }
      } catch {
        return true
      }
    }
  }
  return false
}

/**
 * Only complete, lossless object and array JSON documents qualify.
 * Scalar-looking strings and documents with >53-bit integers stay strings so
 * structured display and subtree copies never silently alter IDs.
 */
export function structuredString(value: string): object | null {
  if (value.length > 512_000) return null
  const text = value.trim()
  if (!text.startsWith('{') && !text.startsWith('[')) return null
  if (hasLossyInteger(text)) return null
  try {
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

export function collectionPreview(value: object): string {
  if (Array.isArray(value)) return value.length === 1 ? '[ 1 item ]' : `[ ${value.length} items ]`
  const keys = Object.keys(value)
  if (!keys.length) return '{}'
  for (let n = Math.min(6, keys.length); n > 0; n--) {
    const names = keys.slice(0, n).join(', ')
    if (names.length <= 48) return `{ ${names}${n < keys.length ? ', …' : ''} }`
  }
  return keys.length === 1 ? '{ 1 field }' : `{ ${keys.length} fields }`
}

export type InlinePart = {
  kind: 'key' | 'string' | 'number' | 'boolean' | 'null' | 'punct'
  text: string
  title?: string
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
