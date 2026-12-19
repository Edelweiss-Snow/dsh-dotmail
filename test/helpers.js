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
      return { accepted: [message.to], rejected: [], response: '250 2.0.0 queued (fake)', messageId: message.messageId }
    },
  }
}

export function fakeInbox(messages = []) {
  const calls = []
  return {
    calls, messages,
    async fetch(args) {
      calls.push(args)
      return args.afterUid === null
        ? { uidValidity: '42', lastUid: 10, messages: [], baseline: true, reset: false }
        : { uidValidity: '42', lastUid: 10 + messages.length, messages: messages.splice(0), baseline: false, reset: false }
    },
  }
}

export function makeEngine({ dir = tempDir(), defaultAccount = account(), smtp = fakeSmtp(), inbox = fakeInbox(), now, uiAccounts, attachments } = {}) {
  let current = now ?? Date.UTC(2026, 11, 19, 9, 0, 0)
  const store = new JsonStore(path.join(dir, 'state.json'))
  const engine = new DotmailEngine({
    store, smtp, inbox, accountsList: defaultAccount ? [defaultAccount.id] : [],
    resolveAccount: async id => (id === defaultAccount?.id ? defaultAccount : undefined),
    clock: () => current,
    ...(uiAccounts ? { uiAccounts } : {}),
    ...(attachments ? { attachments } : {}),
  })
  return { engine, store, smtp, inbox, dir, setNow: value => { current = value }, advance: ms => { current += ms }, now: () => current }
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
