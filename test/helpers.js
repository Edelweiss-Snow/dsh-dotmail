import { DotmailEngine } from '../src/engine.js'
import { JsonStore } from '../src/store.js'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export function tempDir(name = 'dotmail') {
  return fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`))
}

export function account(overrides = {}) {
  return {
    id: 'test', email: 'owner@example.test', name: 'Owner', password: 'test-only-password',
    smtp: { host: '127.0.0.1', port: 2525, secure: false },
    imap: { host: '127.0.0.1', port: 1993, secure: true },
    limits: { dailyLimit: 20, minSpacingMs: 0 },
    ...overrides,
  }
}

export function fakeSmtp({ fail } = {}) {
  const sent = []
  return {
    sent,
    async send({ account: acct, message }) {
      if (fail) return fail(message, sent)
      sent.push({ from: acct.email, ...message })
      // A real server accepts every envelope recipient: To first, then Cc.
      const list = value => (Array.isArray(value) ? value : value === undefined ? [] : [value])
      return {
        accepted: [...list(message.to), ...list(message.cc)],
        rejected: [], response: '250 2.0.0 queued (fake)', messageId: message.messageId,
      }
    },
  }
}

export function fakeInbox(messages = [], { attachments = [] } = {}) {
  const calls = []
  const attachmentCalls = []
  return {
    calls, messages, attachmentCalls,
    async fetch(args) {
      calls.push(args)
      return args.afterUid === null
        ? { uidValidity: '42', lastUid: 10, messages: [], baseline: true, reset: false }
        : { uidValidity: '42', lastUid: 10 + messages.length, messages: messages.splice(0), baseline: false, reset: false }
    },
    // Mirrors ImapInbox.fetchAttachments: named files, capped total size.
    async fetchAttachments({ uid, indexes, maxBytes = 8 * 1024 * 1024 }) {
      attachmentCalls.push({ uid, indexes })
      let budget = maxBytes
      const wanted = Array.isArray(indexes) && indexes.length ? indexes : attachments.map((_, i) => i)
      const out = []
      for (const index of wanted) {
        const file = attachments[index]
        if (!file) continue
        if (file.data.length > budget) { out.push({ index, filename: file.filename, skipped: 'too_large', size: file.data.length }); continue }
        budget -= file.data.length
        out.push({ index, filename: file.filename, contentType: file.contentType, size: file.data.length, content: file.data })
      }
      return { attachments: out, total: attachments.length }
    },
  }
}

/**
 * Stand-in for the real composer (src/assistant.js). Tests must never call a
 * model, but they do need to prove the engine sends what the model wrote —
 * and that a missing or broken model never degrades into canned text.
 */
export function fakeComposer({ body, fail } = {}) {
  const calls = []
  return {
    calls,
    // A configured model that then fails covers the "compose_failed" path;
    // a missing model is `composer === null`.
    available: () => true,
    status: () => ({ ready: true, provider: 'test', model: 'fake-model' }),
    async compose({ task, settings, rule, audience, attachments, history }) {
      calls.push({ task, settings, rule, audience, attachments, history })
      if (fail) throw Object.assign(new Error('model down'), { code: 'COMPOSE_FAILED' })
      return { body: body ?? `由助手自己写的回信（${task.subject}）` }
    },
  }
}

export function makeEngine({ dir = tempDir(), defaultAccount = account(), smtp = fakeSmtp(), inbox = fakeInbox(), now, uiAccounts, attachments, composer } = {}) {
  let current = now ?? Date.UTC(2026, 11, 19, 9, 0, 0)
  const store = new JsonStore(path.join(dir, 'state.json'))
  const engine = new DotmailEngine({
    store, smtp, inbox, accountsList: defaultAccount ? [defaultAccount.id] : [],
    resolveAccount: async id => (id === defaultAccount?.id ? defaultAccount : undefined),
    clock: () => current,
    ...(uiAccounts ? { uiAccounts } : {}),
    ...(attachments ? { attachments } : {}),
    ...(composer ? { composer } : {}),
  })
  return { engine, store, smtp, inbox, dir, composer, setNow: value => { current = value }, advance: ms => { current += ms }, now: () => current }
}

export async function campaignWithRecipients(engine, recipients = [
  { email: 'Alice@Example.test', name: 'Alice', variables: { venue: 'Moss' } },
  { email: 'bob@example.test', name: 'Bob', variables: { venue: 'Cedar' } },
], policy) {
  const c = await engine.createCampaign({
    accountId: 'test', name: 'Venue reservations', subject: 'Table for {{name}} at {{venue}}',
    body: 'Hi {{name}}, I would like to book a table at {{venue}}. Reply to this email if you can help.\nPlease reply STOP if you prefer no further messages.',
    ...(policy ? { policy } : {}),
  })
  await engine.addRecipients({ campaignId: c.id, recipients })
  return engine.getCampaign({ campaignId: c.id })
}

/**
 * Give the assistant a standing instruction covering each of these senders.
 * Since 0.5.3 nothing is answered without one, so a test that wants an
 * automatic reply has to say what authorises it - exactly like a user would.
 */
export async function coverWithRule(engine, senders = [], extra = {}) {
  for (const address of senders) {
    await engine.saveRule({ from: address, instruction: '这类信先应下来，再转告主人。', ...extra })
  }
}

/**
 * Helper for per-message campaigns: the engine offers one draft per ticket
 * and refuses to offer the next while an approval is still in flight.
 * Batch-mode campaigns are covered separately: one approval digest covers
 * every pending draft (see test/batch-send.test.js).
 */
export async function approveAll(engine, id, { limit = 50 } = {}) {
  const tickets = []
  for (let i = 0; i < limit; i++) {
    const ticket = await engine.buildApprovalTicket({ campaignId: id })
    if (ticket.empty) {
      // Nothing offered right now. If an approved letter is still waiting to
      // be sent, stop; otherwise the drafts in flight need a run() first.
      break
    }
    tickets.push(ticket)
    await engine.recordApproval({ campaignId: id, digest: ticket.digest, approved: true })
    break
  }
  return tickets
}

export async function approveNext(engine, id, approved = true) {
  const ticket = await engine.buildApprovalTicket({ campaignId: id })
  if (ticket.empty) return { ticket, outcome: null }
  return { ticket, outcome: await engine.recordApproval({ campaignId: id, digest: ticket.digest, approved }) }
}

export const incoming = (overrides = {}) => {
  const uid = overrides.uid ?? 11
  return {
    uid, messageId: `<reply-${uid}@example.test>`, inReplyTo: null, references: [],
    subject: 'Re: Table', from: [{ address: 'alice@example.test', name: 'Alice' }],
    to: [{ address: 'owner@example.test', name: 'Owner' }], text: 'Yes, Friday works.', date: null,
    autoSubmitted: '', autoReply: '', size: 500, ...overrides,
  }
}
