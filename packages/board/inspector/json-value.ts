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
 * truncation when collapsed.
 */
export function isCollapsibleToken(value: string): boolean {
  return value.length > 32 && !/[\s\p{Cc}\u2028\u2029]/u.test(value)
}

/** Split a collapsible token on Unicode code-point boundaries into an elidable prefix and preserved suffix. */
export function tokenParts(value: string): { prefix: string; suffix: string } {
  const chars = Array.from(value)
  const suffixSize = Math.min(20, Math.floor(chars.length / 3))
  return {
    prefix: chars.slice(0, -suffixSize).join(''),
    suffix: chars.slice(-suffixSize).join(''),
  }
}

// Match JSON strings or numeric tokens so we can detect numbers that lose precision in IEEE-754.
const JSON_TOKEN_RE = /"(?:\\.|[^"\\])*"|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g

function hasLossyNumber(text: string): boolean {
  JSON_TOKEN_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = JSON_TOKEN_RE.exec(text)) !== null) {
    const raw = match[1]
    if (!raw) continue
    const parsed = Number(raw)
    if (!Number.isFinite(parsed) || Object.is(parsed, -0)) return true
    // Check integral values (including exponential or `.0` notation like 9007199254740993e0 or 9007199254740993.0)
    const expMatch = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(raw)
    if (!expMatch) continue
    const sign = expMatch[1] ?? ''
    const intPart = expMatch[2]!
    const fracPart = expMatch[3] ?? ''
    const exp = expMatch[4] ? Number(expMatch[4]) : 0
    if (!Number.isSafeInteger(exp)) return true
    const digits = (intPart + fracPart).replace(/^0+/, '') || '0'
    const decimalShift = exp - fracPart.length
    if (decimalShift >= 0) {
      if (digits !== '0' && digits.length + decimalShift > 16) return true
      const exact = BigInt(`${sign}${digits}${'0'.repeat(decimalShift)}`)
      if (exact > BigInt(Number.MAX_SAFE_INTEGER) || exact < BigInt(Number.MIN_SAFE_INTEGER)) {
        return true
      }
    } else {
      const cut = digits.length + decimalShift
      if (cut > 0 && digits.slice(cut).replace(/0+$/, '') === '') {
        const exact = BigInt(`${sign}${digits.slice(0, cut)}`)
        if (exact > BigInt(Number.MAX_SAFE_INTEGER) || exact < BigInt(Number.MIN_SAFE_INTEGER)) {
          return true
        }
      }
    }
  }
  return false
}

/**
 * Only complete object and array JSON documents whose numbers survive IEEE-754
 * parsing without precision loss qualify. Scalar-looking strings and documents
 * with unsafe integers or non-finite numbers stay strings.
 */
export function structuredString(value: string): object | null {
  if (value.length > 512_000) return null
  const text = value.trim()
  if (!text.startsWith('{') && !text.startsWith('[')) return null
  if (hasLossyNumber(text)) return null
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

export function collectionCount(value: object): string {
  if (Array.isArray(value)) return value.length === 1 ? '[ 1 item ]' : `[ ${value.length} items ]`
  const n = Object.keys(value).length
  if (!n) return '{}'
  return n === 1 ? '{ 1 field }' : `{ ${n} fields }`
}

export function collectionPreview(value: object): string {
  if (Array.isArray(value)) return collectionCount(value)
  const keys = Object.keys(value)
  if (!keys.length) return '{}'
  for (let n = Math.min(6, keys.length); n > 0; n--) {
    const names = keys.slice(0, n).join(', ')
    if (names.length <= 48) return `{ ${names}${n < keys.length ? ', …' : ''} }`
  }
  return collectionCount(value)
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
