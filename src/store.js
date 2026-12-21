import fs from 'node:fs'
import path from 'node:path'
import { DotmailError } from './util.js'

function freshState() {
  return {
    schemaVersion: 1,
    campaigns: {},
    uiAccounts: {},
    replyJobs: {},
    inbound: {},
    sentIndex: {},
    processedInbound: {},
    replyMessages: {},
    pacing: {},
    suppressed: {},
    // One-word "stop"/"退订" replies, queued for a human decision instead of
    // being turned into a permanent block automatically. See syncInbox.
    unsubscribeRequests: {},
    cursors: {},
    counters: {},
    uploads: {},
    // Dotmail-style governance: who may trigger a reply, and under what rules.
    settings: {},
    rules: {},
    tasks: {},
    // Per-mailbox watermark for the sidebar dot: the moment the inbox was last
    // opened. Absent means "never looked", so mail already on disk counts.
    tasksSeenAt: {},
    // One assistant per mailbox: the identity that answers mail arriving there.
    assistants: {},
    audit: [],
  }
}

/**
 * Small, inspectable JSON state with synchronous atomic writes. Writes carry a
 * remaining queue of prior state mutations across async protocol calls.
 */
export class JsonStore {
  constructor(file, { auditLimit = 2000 } = {}) {
    this.file = path.resolve(file)
    this.auditLimit = auditLimit
    this.state = freshState()
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 })
    try {
      const raw = fs.readFileSync(this.file, 'utf8')
      const loaded = JSON.parse(raw)
      if (loaded?.schemaVersion !== 1) throw new Error('unsupported dsh-dotmail store schema version')
      this.state = { ...freshState(), ...loaded }
    } catch (error) {
      if (error.code !== 'ENOENT') {
        throw new DotmailError('STORE_UNREADABLE', `Cannot open the dotmail data file: ${error.message}`)
      }
    }
    this.cleanupTemporaryFiles()
  }

  cleanupTemporaryFiles() {
    const dir = path.dirname(this.file)
    const prefix = `${path.basename(this.file)}.`
    for (const entry of fs.readdirSync(dir)) {
      if (entry.startsWith(prefix) && entry.endsWith('.tmp')) {
        try { fs.unlinkSync(path.join(dir, entry)) } catch { /* another process owns it */ }
      }
    }
  }

  commit() {
    const tmp = `${this.file}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`
    const body = `${JSON.stringify(this.state, null, 2)}\n`
    let fd
    try {
      fd = fs.openSync(tmp, 'wx', 0o600)
      fs.writeFileSync(fd, body, 'utf8')
      fs.fsyncSync(fd)
      fs.closeSync(fd)
      fd = undefined
      fs.renameSync(tmp, this.file)
      try { fs.chmodSync(this.file, 0o600) } catch { /* best effort on non-POSIX */ }
    } catch (error) {
      if (fd !== undefined) try { fs.closeSync(fd) } catch { /* ignore */ }
      try { fs.unlinkSync(tmp) } catch { /* ignore */ }
      throw new DotmailError('STORE_WRITE_FAILED', `Could not save dotmail state: ${error.message}`)
    }
  }

  audit(entry, now) {
    this.state.audit.push({ at: new Date(now).toISOString(), ...entry })
    if (this.state.audit.length > this.auditLimit) {
      this.state.audit.splice(0, this.state.audit.length - this.auditLimit)
    }
  }
}
