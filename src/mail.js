import nodemailer from 'nodemailer'
import { ImapFlow } from 'imapflow'
import { simpleParser } from 'mailparser'
import { createHash } from 'node:crypto'
import { DotmailError, oneLine } from './util.js'

/**
 * Actual network adapters are isolated here. No secret is logged, returned, or
 * attached to thrown mail errors. Transport implementations are replaceable so
 * the approval/scheduling state machine can be tested without a network.
 */

// A newsletter written only in HTML used to arrive with an empty body, so the
// assistant answered nothing. Converting HTML to text costs memory, so the
// markup is capped: past that the parser reports the truncation instead.
const MAX_HTML_BYTES = 512 * 1024
const PARSE_OPTIONS = {
  skipTextToHtml: true,
  maxHtmlLengthToParse: MAX_HTML_BYTES,
}

function smtpOptions(account) {
  const smtp = account.smtp
  return {
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    requireTLS: smtp.requireTls ?? !smtp.secure,
    auth: { user: account.login ?? account.email, pass: account._password },
    connectionTimeout: account.timeoutMs ?? 20000,
    greetingTimeout: account.timeoutMs ?? 20000,
    socketTimeout: (account.timeoutMs ?? 20000) + 10000,
    // Certificate verification is on unless a local loopback test explicitly
    // sets rejectUnauthorized:false. Plaintext is restricted in index.js.
    tls: { rejectUnauthorized: smtp.rejectUnauthorized !== false, servername: smtp.host },
  }
}

function imapOptions(account) {
  const imap = account.imap
  return {
    host: imap.host,
    port: imap.port,
    secure: imap.secure,
    auth: { user: account.login ?? account.email, pass: account._password },
    connectionTimeout: account.timeoutMs ?? 20000,
    greetingTimeout: account.timeoutMs ?? 20000,
    socketTimeout: account.timeoutMs ?? 30000,
    doSTARTTLS: Boolean(imap.requireTls ?? !imap.secure),
    tls: { rejectUnauthorized: imap.rejectUnauthorized !== false, servername: imap.host },
    logger: false,
    emitLogs: false,
  }
}

export class SmtpTransport {
  constructor() {
    this.pools = new Map()
  }

  /**
   * A bulk campaign hands several messages to SMTP at once. Keeping the pool
   * warm avoids paying a fresh TCP/TLS/AUTH handshake per recipient, while
   * `maxConnections` caps how many simultaneous sessions this account opens.
   * Accounts without an explicit bulk concurrency keep the old one-off path.
   */
  #poolFor(account, password, concurrency) {
    const signature = createHash('sha256').update(JSON.stringify([
      account.id, account.email, account.login ?? account.email, password,
      account.smtp.host, account.smtp.port, account.smtp.secure,
      account.smtp.requireTls ?? !account.smtp.secure,
      account.smtp.rejectUnauthorized !== false, concurrency, account.timeoutMs ?? 20000,
    ])).digest('hex')
    const key = String(account.id ?? account.email)
    const existing = this.pools.get(key)
    if (existing?.signature === signature) return existing.transport
    if (existing) {
      try { existing.transport.close() } catch { /* old pool already closing */ }
      this.pools.delete(key)
    }
    const transport = nodemailer.createTransport({
      ...smtpOptions({ ...account, _password: password }),
      pool: true,
      maxConnections: concurrency,
      maxMessages: Infinity,
    })
    this.pools.set(key, { signature, transport })
    return transport
  }

  close() {
    for (const { transport } of this.pools.values()) {
      try { transport.close() } catch { /* best effort on shutdown/credential change */ }
    }
    this.pools.clear()
  }

  /** Authentication-only SMTP check. Never sends a message and closes the transport. */
  async verify({ account, password }) {
    const transport = nodemailer.createTransport(smtpOptions({ ...account, _password: password }))
    try {
      await transport.verify()
      return { ok: true }
    } catch (error) {
      throw safeSmtpError(error, 'SMTP verification failed')
    } finally {
      transport.close()
    }
  }

  async send({ account, password, message }) {
    const concurrency = Number.isInteger(account.limits?.concurrency)
      ? Math.max(1, Math.min(account.limits.concurrency, 64)) : 1
    const pooled = concurrency > 1
    const transport = pooled
      ? this.#poolFor(account, password, concurrency)
      : nodemailer.createTransport(smtpOptions({ ...account, _password: password }))
    try {
      const info = await transport.sendMail(messageSpec(account, message))
      return {
        accepted: Array.isArray(info.accepted) ? info.accepted.map(String) : [],
        rejected: Array.isArray(info.rejected) ? info.rejected.map(String) : [],
        response: String(info.response ?? '').slice(0, 1000),
        messageId: info.messageId ?? message.messageId,
        // RFC 3461: the server only promises bounces when NOTIFY was requested.
        // Keeping the envelope recipients lets the engine match a DSN later.
        envelopeTo: Array.isArray(info.envelope?.to) ? info.envelope.to.map(String) : [],
      }
    } catch (error) {
      // Do not pass the raw SMTP exchange or transport object back to the model.
      throw safeSmtpError(error, 'SMTP send failed')
    } finally {
      if (!pooled) transport.close()
    }
  }
}

/**
 * One nodemailer message object, shared by the SMTP send and the IMAP copy.
 *
 * A copy that differs from what left the server is worse than no copy: the
 * "Sent" folder would hold a message the recipient never got. So both paths
 * build their content here, and the raw bytes for IMAP APPEND come from the
 * same stream nodemailer uses.
 */
function messageSpec(account, message) {
  return {
    from: account.name ? { name: oneLine(account.name), address: account.email } : account.email,
    to: message.to,
    // A reply copy to the owner is built by the engine; dropping it here
    // would silently break "cc me on every answer".
    ...(Array.isArray(message.cc) && message.cc.length ? { cc: message.cc } : {}),
    subject: message.subject,
    text: message.body,
    // Without an HTML part newlines collapse in some preview panes. Both
    // alternatives describe the same approved body; text stays authoritative.
    ...(message.bodyHtml ? { html: message.bodyHtml } : {}),
    messageId: message.messageId,
    inReplyTo: message.inReplyTo ?? undefined,
    references: message.references?.length ? message.references : undefined,
    // Paths were re-hashed by the engine immediately before this call; the
    // approval digest binds filename + size + SHA-256, not the path.
    ...(message.attachments?.length
      ? { attachments: message.attachments.map(a => ({ filename: a.filename, path: a.path })) }
      : {}),
    headers: {
      'X-DSH-Dotmail-Campaign': message.campaignId,
      'Auto-Submitted': 'no',
      // Bulk mail must offer a way out in the client itself. The mailbox
      // address is the fallback when no per-campaign opt-out exists.
      ...(message.listUnsubscribe ? { 'List-Unsubscribe': message.listUnsubscribe } : {}),
      ...(message.listUnsubscribePost ? { 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : {}),
    },
  }
}

function safeSmtpError(error, prefix) {
  let response = error?.response
  if (typeof response !== 'string') {
    try { response = JSON.stringify(response ?? '') } catch { response = '' }
  }
  const err = new Error(`${prefix}: ${oneLine(response || error?.message || 'SMTP error').slice(0, 500)}`)
  err.code = typeof error?.code === 'string' ? error.code.slice(0, 80) : 'SMTP_ERROR'
  // Nodemailer wraps data/envelope stage failures as EENVELOPE/EMESSAGE even
  // when the peer returned a retryable 4xx (e.g. 451). Preserve the numeric
  // reply so scheduling can classify 4xx vs 5xx.
  if (Number.isInteger(error?.responseCode) && error.responseCode >= 100 && error.responseCode <= 599) err.responseCode = error.responseCode
  return err
}

export class ImapInbox {
  /**
   * Read the attachments of one message on demand.
   *
   * Polling deliberately never loads attachment bytes, so a 20 MB file cannot
   * exhaust the poll budget. This runs only when someone asks about that one
   * message, and it refuses to pull more than `maxBytes` in total.
   */
  async fetchAttachments({ account, password, uid, indexes, maxBytes = 8 * 1024 * 1024 }) {
    const client = await this.#connect(account, password)
    try {
      await client.mailboxOpen('INBOX', { readOnly: true })
      let parsed = null
      for await (const raw of client.fetch(String(uid), { source: true }, { uid: true })) {
        if (raw.source) parsed = await simpleParser(raw.source, PARSE_OPTIONS)
      }
      if (!parsed) throw new DotmailError('ATTACHMENT_MISSING', 'That message is no longer in the mailbox')
      const all = Array.isArray(parsed.attachments) ? parsed.attachments : []
      const wanted = Array.isArray(indexes) && indexes.length ? indexes : all.map((_, i) => i)
      const out = []
      let budget = maxBytes
      for (const index of wanted) {
        const item = all[index]
        if (!item) continue
        const size = item.content?.length ?? 0
        if (size > budget) {
          out.push({ index, filename: item.filename ?? '', skipped: 'too_large', size })
          continue
        }
        budget -= size
        out.push({ index, filename: item.filename ?? '', contentType: item.contentType ?? '', size, content: item.content })
      }
      return { attachments: out, total: all.length }
    } catch (error) {
      if (error?.code === 'ATTACHMENT_MISSING') throw error
      throw safeImapError(error, 'IMAP attachment read failed')
    } finally {
      try { await client.logout() } catch { /* connection may already be closed */ }
    }
  }

  /**
   * Append an already-sent message to the mailbox's Sent folder.
   *
   * SMTP has no idea what the mailbox stored, so without this the user's own
   * mail client shows nothing they sent through dotmail. The candidate folder
   * names are the ordinary ones; `\\Sent` flags let the server pick. A missing
   * Sent folder must never fail a send that already succeeded.
   */
  async appendSent({ account, password, message }) {
    const client = await this.#connect(account, password)
    try {
      const raw = messageSpec(account, message)
      const stream = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'unix' })
      const built = await stream.sendMail(raw)
      const candidates = [account.sentMailbox, 'Sent', 'Sent Items', 'Sent Messages', 'INBOX.Sent']
        .filter(x => typeof x === 'string' && x.trim())
      let lastError
      for (const path of candidates) {
        try {
          await client.append(path, built.message, ['\\Seen'], new Date())
          return { appended: true, mailbox: path }
        } catch (error) {
          lastError = error
          if (error?.code === 'AUTHENTICATIONFAILED' || error?.code === 'UNAVAILABLE') break
        }
      }
      return { appended: false, reason: oneLine(lastError?.responseText ?? lastError?.message ?? 'no Sent folder').slice(0, 200) }
    } catch (error) {
      return { appended: false, reason: oneLine(error?.responseText ?? error?.message ?? 'IMAP append failed').slice(0, 200) }
    } finally {
      try { await client.logout() } catch { /* connection may already be closed */ }
    }
  }

  /** Read-only IMAP authentication and INBOX availability check. Never marks messages read. */
  async verify({ account, password }) {
    const client = await this.#connect(account, password)
    try {
      const mailbox = await client.mailboxOpen('INBOX', { readOnly: true })
      return { ok: true, exists: mailbox.exists ?? 0 }
    } catch (error) {
      throw safeImapError(error, 'IMAP verification failed')
    } finally {
      try { await client.logout() } catch { /* connection may already be closed */ }
    }
  }

  async #connect(account, password) {
    const client = new ImapFlow(imapOptions({ ...account, _password: password }))
    client.on('error', () => { /* consumed by awaited commands; avoids unhandled transport errors */ })
    try {
      await client.connect()
    } catch (error) {
      const err = new Error(`IMAP connect failed: ${oneLine(error.responseText ?? error.message).slice(0, 500)}`)
      err.code = typeof error.code === 'string' ? error.code.slice(0, 80) : 'IMAP_ERROR'
      throw err
    }
    return client
  }

  /**
   * Wait on the mailbox until the server announces new mail. This is IMAP
   * IDLE, the same mechanism a desktop mail client uses; resolving early is
   * normal and the caller re-enters. Never marks anything read.
   */
  async waitForMail({ account, password, signal }) {
    if (signal?.aborted) return { aborted: true }
    const client = await this.#connect(account, password)
    try {
      await client.mailboxOpen('INBOX', { readOnly: true })
      const aborted = await new Promise(resolve => {
        const finish = reason => { cleanup(); resolve(reason) }
        const cleanup = () => {
          client.off('exists', onExists)
          client.off('close', onClose)
          client.off('error', onClose)
          signal?.removeEventListener?.('abort', onAbort)
        }
        const onExists = () => finish('mail')
        const onClose = () => finish('closed')
        const onAbort = () => finish('aborted')
        client.on('exists', onExists)
        client.on('close', onClose)
        client.on('error', onClose)
        signal?.addEventListener?.('abort', onAbort, { once: true })
      })
      return { aborted: aborted === 'aborted', reason: aborted }
    } finally {
      try { await client.logout() } catch { /* connection may already be closed */ }
    }
  }

  /**
   * Return the mailbox UID baseline without reading or marking any message.
   * When `afterUid` is provided, only messages above that UID are read.
   */
  async fetch({ account, password, afterUid = null, maxMessages = 20, maxBytes = 262144, onReset }) {
    const client = await this.#connect(account, password)
    try {
      const mailbox = await client.mailboxOpen('INBOX', { readOnly: true })
      // Some IMAP servers/libraries return UIDVALIDITY as a BigInt. It is an
      // identifier, not a JSON number; keep the exact decimal text instead of
      // stringifying an object that contains a BigInt (which throws).
      if (mailbox.uidValidity === undefined || mailbox.uidValidity === null) throw new Error('IMAP mailbox did not report UIDVALIDITY')
      const uidValidity = String(mailbox.uidValidity)
      if (!uidValidity) throw new Error('IMAP mailbox did not report UIDVALIDITY')
      // Some servers (163 among them) omit UIDNEXT from the SELECT response.
      // Treating a missing value as 0 made every pass conclude "nothing new",
      // so no mail was ever read. Derive the next UID from the highest UID in
      // the mailbox instead of trusting a field the server may not send.
      let uidNext = Number(mailbox.uidNext)
      if (!Number.isSafeInteger(uidNext) || uidNext <= 0) {
        let highest = 0
        for await (const probe of client.fetch('*', { uid: true }, { uid: true })) {
          if (Number.isSafeInteger(probe.uid)) highest = Math.max(highest, probe.uid)
        }
        uidNext = highest + 1
      }
      if (afterUid === null || afterUid.uidValidity !== uidValidity) {
        return { uidValidity, lastUid: Math.max(0, uidNext - 1), messages: [], baseline: true, reset: afterUid !== null }
      }
      const startUid = afterUid.lastUid + 1
      if (uidNext <= startUid) return { uidValidity, lastUid: afterUid.lastUid, messages: [], baseline: false }
      // Envelope-only discovery is bounded; raw bodies of only eligible small
      // messages are downloaded. No flags are changed (mailbox is read-only).
      const found = []
      for await (const msg of client.fetch(`${startUid}:*`, { uid: true, size: true }, { uid: true })) {
        if (Number.isSafeInteger(msg.uid) && msg.uid >= startUid) found.push({ uid: msg.uid, size: Number(msg.size ?? 0) })
      }
      found.sort((a, b) => a.uid - b.uid)
      const selected = found.slice(0, maxMessages)
      const messages = []
      for (const entry of selected) {
        if (entry.size > maxBytes) {
          messages.push({ uid: entry.uid, skipped: 'too_large', size: entry.size })
          continue
        }
        for await (const raw of client.fetch(`${entry.uid}`, { uid: true, source: true }, { uid: true })) {
          if (raw.uid !== entry.uid || !raw.source) continue
          let parsed
          try {
            parsed = await simpleParser(raw.source, PARSE_OPTIONS)
          } catch {
            messages.push({ uid: entry.uid, skipped: 'unparseable' })
            continue
          }
          messages.push(messageView({ parsed, uid: entry.uid, size: entry.size }))
          break
        }
      }
      // Only advance over messages whose processing outcome is durable. A
      // skipped message is consumed too; it remains available in the mailbox.
      const lastUid = selected.length > 0 ? selected[selected.length - 1].uid : found.length > 0 ? found[0].uid : Math.max(afterUid.lastUid, uidNext - 1)
      return { uidValidity, lastUid, messages, baseline: false, reset: false, hasMore: found.length > selected.length }
    } catch (error) {
      throw safeImapError(error, 'IMAP read failed')
    } finally {
      try { await client.logout() } catch { /* connection may already be closed */ }
    }
  }
}

function safeImapError(error, prefix) {
  const raw = typeof error?.responseText === 'string' ? error.responseText : error?.message
  const err = new Error(`${prefix}: ${oneLine(raw ?? 'IMAP error').slice(0, 500)}`)
  err.code = typeof error?.code === 'string' ? error.code.slice(0, 80) : 'IMAP_ERROR'
  return err
}

/**
 * One parsed message, in the shape the engine consumes.
 *
 * Extracted from the IMAP loop so the HTML and bounce paths can be tested
 * against real raw bytes: a newsletter written only in HTML and an RFC 3464
 * report are exactly the two inputs that used to be silently mis-read.
 */
export function messageView({ parsed, uid, size }) {
  const bodyText = parsed.text && parsed.text.trim() ? parsed.text : ''
  // An HTML-only letter parsed into an empty body used to reach the assistant
  // as an explanation-free blank. Keep the parsed text, and say plainly when
  // there was no readable body at all.
  const bodyNote = bodyText ? '' : (parsed.attachments?.length ? 'no_text_body' : 'empty_body')
  return {
    uid,
    messageId: Array.isArray(parsed.messageId) ? parsed.messageId[0] : parsed.messageId ?? null,
    inReplyTo: parsed.inReplyTo ?? null,
    references: parsed.references ?? null,
    subject: parsed.subject ?? '',
    from: parsed.from?.value?.map(x => ({ address: x.address ?? '', name: x.name ?? '' })) ?? [],
    fromName: parsed.from?.value?.[0]?.name ?? '',
    // Attachment metadata only: contents are not fetched into memory, so a
    // large file cannot exhaust the poll budget. The task view shows what
    // arrived and asks the human before anything is read further.
    attachments: Array.isArray(parsed.attachments)
      ? parsed.attachments.slice(0, 10).map(a => ({ filename: a.filename ?? '', size: a.size ?? 0, contentType: a.contentType ?? '' }))
      : [],
    to: parsed.to?.value?.map(x => ({ address: x.address ?? '', name: x.name ?? '' })) ?? [],
    // Cc decides whether this was handed over as a copy ("reply to everyone on
    // the thread") or straight to the assistant.
    cc: parsed.cc?.value?.map(x => ({ address: x.address ?? '', name: x.name ?? '' })) ?? [],
    text: bodyText,
    bodyNote,
    // A delivery-status report is how a server says "this address does not
    // exist". Without reading it the campaign stays 'sent' forever.
    deliveryStatus: deliveryStatus(parsed),
    date: parsed.date?.toISOString?.() ?? null,
    autoSubmitted: oneLine(parsed.headers?.get('auto-submitted') ?? ''),
    // Newsletters and receipts advertise themselves; a reply to one is never
    // what the owner meant.
    automatedHints: oneLine([
      parsed.headers?.get('list-unsubscribe'),
      parsed.headers?.get('list-id'),
      parsed.headers?.get('precedence'),
    ].filter(Boolean).join(' ')).slice(0, 300),
    autoReply: oneLine(parsed.headers?.get('x-autoreply') ?? parsed.headers?.get('x-autorespond') ?? ''),
    authenticationResults: oneLine(parsed.headers?.get('authentication-results') ?? '').slice(0, 2000),
    size,
  }
}

/** Parse raw RFC 822 bytes exactly as the inbox poll does. Test-visible. */
export async function parseRaw(raw) {
  return messageView({ parsed: await simpleParser(raw, PARSE_OPTIONS), uid: 1, size: Buffer.byteLength(raw) })
}

/**
 * Recognise an RFC 3464/3461 delivery-status notification.
 *
 * Mailparser folds `message/delivery-status` into `text`, so the per-recipient
 * fields are read from there instead of from an attachment. Only what the
 * engine needs is returned: which address failed, how permanently, and which
 * of our messages it was. Anything unrecognised is reported as `null` rather
 * than guessed, so ordinary mail is never mistaken for a bounce.
 */
function deliveryStatus(parsed) {
  const type = parsed.headers?.get?.('content-type')
  const mime = typeof type === 'object' ? String(type.value ?? '') : String(type ?? '')
  const fields = String(parsed.text ?? '')
  const isReport = /multipart\/report/i.test(mime) && /delivery-status/i.test(mime)
  const looksLikeReport = isReport || (/^\s*(Final-Recipient|Status|Action):/im.test(fields) && /Reporting-MTA:/i.test(fields))
  if (!looksLikeReport) return null
  const pick = name => {
    const match = fields.match(new RegExp(`^${name}\\s*:\\s*(.+)$`, 'im'))
    return match ? oneLine(match[1]).slice(0, 300) : ''
  }
  const recipientField = pick('Final-Recipient') || pick('Original-Recipient')
  const recipient = (recipientField.split(';').pop() ?? '').trim().toLowerCase()
  const status = pick('Status')
  const action = pick('Action').toLowerCase()
  const diagnostic = pick('Diagnostic-Code')
  // `message/rfc822` carries the message we sent; its Message-ID is the only
  // reliable way back to the campaign the report is about.
  const inner = (Array.isArray(parsed.attachments) ? parsed.attachments : [])
    .find(a => /message\/rfc822|message\/global/i.test(String(a.contentType ?? '')))
  let originalMessageId = ''
  if (inner?.content) {
    const raw = String(inner.content)
    const match = raw.match(/^Message-I[dD]\s*:\s*(<[^>]+>)/m)
    originalMessageId = match ? match[1] : ''
  }
  // 5.x.x is permanent (stop retrying), 4.x.x temporary (the server may still
  // deliver). Reporting "failed" for a temporary defer would cancel a campaign.
  const permanent = /^5\./.test(status) || action === 'failed'
  return {
    recipient,
    status: status || null,
    action: action || null,
    diagnostic: diagnostic || null,
    originalMessageId: originalMessageId || null,
    permanent,
  }
}
