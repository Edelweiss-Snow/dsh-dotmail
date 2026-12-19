import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fail, oneLine } from './util.js'

/**
 * Attachment storage for the panel.
 *
 * Files live outside the campaign state as content-addressed blobs (the file
 * name is the SHA-256 of the bytes), so the approval digest can bind the exact
 * content a human reviewed. The digest records name + size + hash; sending
 * re-hashes the blob first and refuses when it no longer matches.
 */

export const MAX_FILE_BYTES = 10 * 1024 * 1024
export const MAX_FILES = 5
export const MAX_TOTAL_BYTES = 20 * 1024 * 1024
/** Staged uploads that never made it into a campaign are dropped after this. */
export const UPLOAD_TTL_MS = 2 * 60 * 60 * 1000

export function normalizeFilename(raw) {
  const base = String(raw ?? '').split(/[\\/]/).pop() ?? ''
  const cleaned = oneLine(base).replace(/[\u0000-\u001f\u007f]/g, '').trim()
  if (!cleaned) fail('INVALID_ATTACHMENT', 'An attachment needs a file name')
  if (cleaned.length > 120) fail('INVALID_ATTACHMENT', 'Attachment file name is too long (max 120 characters)')
  if (cleaned.startsWith('.')) fail('INVALID_ATTACHMENT', 'Attachment file name cannot start with a dot')
  return cleaned
}

/** Decode one upload payload. Size limits are enforced before anything is written. */
export function decodeUpload({ filename, contentBase64 }) {
  const name = normalizeFilename(filename)
  if (typeof contentBase64 !== 'string' || contentBase64.trim() === '') {
    fail('INVALID_ATTACHMENT', 'Attachment content is empty')
  }
  if (!/^[A-Za-z0-9+/=\s]+$/.test(contentBase64)) {
    fail('INVALID_ATTACHMENT', 'Attachment content must be base64')
  }
  const buffer = Buffer.from(contentBase64, 'base64')
  if (buffer.length === 0) fail('INVALID_ATTACHMENT', 'Attachment content is empty')
  if (buffer.length > MAX_FILE_BYTES) {
    fail('ATTACHMENT_TOO_LARGE', `"${name}" is ${(buffer.length / 1048576).toFixed(1)} MB; the limit is ${MAX_FILE_BYTES / 1048576} MB per file`)
  }
  return { filename: name, buffer }
}

export class AttachmentStore {
  constructor(dir) {
    this.dir = path.resolve(dir)
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 })
  }

  pathFor(sha256) {
    if (!/^[a-f0-9]{64}$/.test(String(sha256))) fail('ATTACHMENT_MISSING', 'Attachment reference is not valid')
    return path.join(this.dir, sha256)
  }

  /** Write content-addressed bytes; returns the metadata that goes into state. */
  write({ filename, buffer }) {
    const hash = createHash('sha256').update(buffer).digest('hex')
    const target = this.pathFor(hash)
    if (!fs.existsSync(target)) {
      const tmp = `${target}.${process.pid}.${Date.now()}.tmp`
      try {
        fs.writeFileSync(tmp, buffer, { mode: 0o600 })
        fs.renameSync(tmp, target)
      } catch (error) {
        try { fs.unlinkSync(tmp) } catch { /* ignore */ }
        fail('ATTACHMENT_WRITE_FAILED', `Could not store the attachment: ${error.message}`)
      }
    }
    return { filename, size: buffer.length, sha256: hash }
  }

  /**
   * Re-hash the blob right before it is sent. A mismatch means the bytes a
   * human approved are no longer the bytes on disk, so the send must stop.
   */
  verify(meta) {
    const target = this.pathFor(meta.sha256)
    let data
    try { data = fs.readFileSync(target) } catch {
      fail('ATTACHMENT_MISSING', `Attachment "${meta.filename}" is missing from local storage; attach it again and re-approve`)
    }
    const actual = createHash('sha256').update(data).digest('hex')
    if (actual !== meta.sha256 || data.length !== meta.size) {
      fail('ATTACHMENT_CHANGED', `Attachment "${meta.filename}" no longer matches what was approved; attach it again and re-approve`)
    }
    return target
  }

  remove(meta) {
    try { fs.unlinkSync(this.pathFor(meta.sha256)) } catch { /* already gone */ }
  }

  exists(meta) {
    try { return fs.statSync(this.pathFor(meta.sha256)).size === meta.size } catch { return false }
  }
}

export function totalBytes(list) {
  return (Array.isArray(list) ? list : []).reduce((sum, a) => sum + (Number(a?.size) || 0), 0)
}

/** Public, secret-free view of an attachment for tickets, summaries and the panel. */
export function attachmentView(meta) {
  return { id: meta.id, filename: meta.filename, size: meta.size, sha256: meta.sha256 }
}
