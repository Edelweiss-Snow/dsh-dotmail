import { createHash, randomBytes, randomUUID } from 'node:crypto'

export function newId(prefix) {
  return `${prefix}_${randomUUID().replaceAll('-', '').slice(0, 20)}`
}

export function nowIso(value) {
  return new Date(value).toISOString()
}

/** Stable JSON for approval digests: object keys are sorted recursively. */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
}

export function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

export function nonce(bytes = 12) {
  return randomBytes(bytes).toString('hex')
}

export function truncate(value, maxChars) {
  const text = String(value ?? '')
  if (text.length <= maxChars) return { text, truncated: false }
  return { text: `${text.slice(0, maxChars)}\n…[truncated by dsh-dotmail]`, truncated: true }
}

export function oneLine(value) {
  return String(value ?? '').replace(/[\r\n\u0000]+/g, ' ').replace(/[ \t]+/g, ' ').trim()
}

export class DotmailError extends Error {
  constructor(code, message, details) {
    super(message)
    this.name = 'DotmailError'
    this.code = code
    if (details !== undefined) this.details = details
  }
}

export function fail(code, message, details) {
  throw new DotmailError(code, message, details)
}

// Deliberately conservative: one addr-spec, ASCII, no display-name syntax, no
// commas/multiple-recipient headers. Agents may pass names separately.
export function normalizeEmail(raw) {
  if (typeof raw !== 'string') fail('INVALID_RECIPIENT', 'Email must be a string')
  const email = raw.trim().toLowerCase()
  if (email.length > 254 || email.includes('\r') || email.includes('\n')) {
    fail('INVALID_RECIPIENT', 'Enter one plain email address without line breaks')
  }
  const pieces = email.split('@')
  if (pieces.length !== 2 || !/^[a-z0-9.!#$%&'*+\/=?^_`{|}~-]+$/i.test(pieces[0]) ||
      pieces[0].length > 64 || pieces[0].startsWith('.') || pieces[0].endsWith('.') ||
      pieces[0].includes('..') || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(pieces[1]) ||
      pieces[1].length > 253) {
    fail('INVALID_RECIPIENT', `Not a valid plain email address: ${oneLine(raw).slice(0, 80)}`)
  }
  return email
}

export function normalizeAccountEmail(raw) {
  return normalizeEmail(raw)
}

/** Normalize RFC Message-ID values for reliable thread indexing. */
export function normalizeMessageId(raw) {
  if (raw === undefined || raw === null) return null
  const first = Array.isArray(raw) ? raw[0] : String(raw).trim().split(/\s+/)[0]
  if (!first) return null
  const cleaned = String(first).replace(/^[<\s]+|[>\s]+$/g, '').trim()
  if (!cleaned || cleaned.length > 998 || /[\r\n<>]/.test(cleaned)) return null
  return `<${cleaned}>`
}

export function normalizeMessageIds(raw) {
  if (raw === undefined || raw === null) return []
  const list = Array.isArray(raw) ? raw : String(raw).split(/\s+/)
  return [...new Set(list.map(normalizeMessageId).filter(Boolean))]
}

export function isoDay(now) {
  return new Date(now).toISOString().slice(0, 10)
}
