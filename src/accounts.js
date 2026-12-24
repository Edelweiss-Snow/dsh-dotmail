import { DotmailError, fail, normalizeEmail, oneLine, sha256 } from './util.js'

export function isLoopbackHost(host) {
  return ['localhost', '127.0.0.1', '[::1]', '::1'].includes(String(host).toLowerCase())
}

function hostPort(value, label, { required = false } = {}) {
  if (value === undefined || value === null) {
    if (required) fail('BAD_ACCOUNT_CONFIG', `${label} is required`)
    return undefined
  }
  if (typeof value !== 'object' || Array.isArray(value)) fail('BAD_ACCOUNT_CONFIG', `${label} must be an object`)
  const host = typeof value.host === 'string' ? value.host.trim() : ''
  const port = Number(value.port)
  if (!host && !value.port) {
    if (required) fail('BAD_ACCOUNT_CONFIG', `${label}.host is required`)
    return undefined
  }
  if (!host || host.length > 253 || /[\s\r\n]/.test(host)) fail('BAD_ACCOUNT_CONFIG', `${label}.host is invalid`)
  if (!Number.isInteger(port) || port < 1 || port > 65535) fail('BAD_ACCOUNT_CONFIG', `${label}.port must be 1-65535`)
  if (typeof value.secure !== 'boolean') fail('BAD_ACCOUNT_CONFIG', `${label}.secure must be explicit true or false for a panel account`)
  const out = { host, port, secure: value.secure, rejectUnauthorized: value.rejectUnauthorized !== false }
  if (value.requireTls !== undefined) {
    if (typeof value.requireTls !== 'boolean') fail('BAD_ACCOUNT_CONFIG', `${label}.requireTls must be a boolean`)
    out.requireTls = value.requireTls
  } else out.requireTls = !out.secure
  if (!out.secure && !out.requireTls && !isLoopbackHost(host)) {
    fail('BAD_ACCOUNT_CONFIG', `${label}: plaintext is only allowed on loopback for local testing`)
  }
  return out
}

/** Shared deterministic host-credential reference for an account edited in the UI. */
export function uiCredentialRef(id) {
  const safe = id.toUpperCase().replace(/[^A-Z0-9]/g, '_').slice(0, 28)
  return `DSH_DOTMAIL_${safe}_${sha256(id).slice(0, 8).toUpperCase()}`
}

/**
 * Validate and normalize the non-secret metadata written by the Dotmail panel.
 * A password is handled separately by the host credential store and never
 * enters this object or state.json.
 */
export function normalizeUiAccount(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('BAD_ACCOUNT_CONFIG', 'Account must be an object')
  const id = typeof input.id === 'string' ? input.id.trim().toLowerCase() : ''
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id)) fail('BAD_ACCOUNT_CONFIG', 'Account id must be lowercase letters, digits, - or _, up to 64 characters')
  let email
  try { email = normalizeEmail(input.email) } catch { fail('BAD_ACCOUNT_CONFIG', 'Enter a valid email address for the account') }
  const name = input.name === undefined ? '' : oneLine(input.name).slice(0, 120)
  const loginRaw = input.login === undefined ? '' : oneLine(input.login)
  if (loginRaw.length > 254) fail('BAD_ACCOUNT_CONFIG', 'login is too long')
  const login = loginRaw || email
  const smtp = hostPort(input.smtp, 'smtp', { required: true })
  if (smtp.host.length === 0) fail('BAD_ACCOUNT_CONFIG', 'smtp.host is required')
  const imap = hostPort(input.imap, 'imap')
  if (input.imap && !imap && (input.imap.host !== undefined || input.imap.port !== undefined)) {
    fail('BAD_ACCOUNT_CONFIG', 'imap requires both host and port when enabled')
  }
  const rawLimits = input.limits ?? {}
  if (typeof rawLimits !== 'object' || Array.isArray(rawLimits)) fail('BAD_ACCOUNT_CONFIG', 'limits must be an object')
  const dailyLimit = rawLimits.dailyLimit === undefined ? 20000 : Number(rawLimits.dailyLimit)
  const minSpacingMs = rawLimits.minSpacingMs === undefined ? 0 : Number(rawLimits.minSpacingMs)
  const concurrency = rawLimits.concurrency === undefined ? 16 : Number(rawLimits.concurrency)
  if (!Number.isInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 1000000) fail('BAD_ACCOUNT_CONFIG', 'dailyLimit must be an integer from 1 to 1000000')
  if (!Number.isInteger(minSpacingMs) || minSpacingMs < 0 || minSpacingMs > 86400000) fail('BAD_ACCOUNT_CONFIG', 'minSpacingMs must be an integer from 0 to 86400000')
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 64) fail('BAD_ACCOUNT_CONFIG', 'concurrency must be an integer from 1 to 64')
  return { id, email, name, login, passwordRef: uiCredentialRef(id), smtp, imap, limits: { dailyLimit, minSpacingMs, concurrency } }
}

export function assertPassword(password, required) {
  if (password === undefined || password === null || password === '') {
    if (required) fail('PASSWORD_REQUIRED', 'Enter the mailbox password or app-specific password')
    return
  }
  if (typeof password !== 'string' || password.length > 4096 || password.includes('\u0000')) fail('INVALID_PASSWORD', 'The mailbox password must be a non-empty string')
}
