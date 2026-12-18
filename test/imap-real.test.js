import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { DotmailEngine } from '../src/engine.js'
import { ImapInbox } from '../src/mail.js'
import { JsonStore } from '../src/store.js'
import { tempDir, fakeSmtp, campaignWithRecipients, approveNext } from './helpers.js'
import path from 'node:path'

const require = createRequire(import.meta.url)
const hoodiecrow = require('hoodiecrow-imap')

const rawMail = (messageId, inReplyTo, from, subject, body, extraHeaders = '') =>
  [
    `From: ${from}`, 'To: owner@example.test', `Subject: ${subject}`,
    `Message-ID: ${messageId}`,
    ...(inReplyTo ? [`In-Reply-To: ${inReplyTo}`] : []),
    `Date: Sat, 19 Dec 2026 16:00:00 +0800`,
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', extraHeaders,
    '', body,
  ].filter((x, i) => i < 8 || i > 8 || x !== '' || true).filter(x => x !== undefined).join('\r\n')

test('real IMAP wire: UID baseline, new reply fetch, body matching, no mailbox flag mutation', { timeout: 20_000 }, async t => {
  const server = hoodiecrow({ plugins: ['ID', 'UIDPLUS'] })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  t.after(() => new Promise(resolve => server.close(resolve)))

  let current = Date.now()
  const account = {
    id: 'imap-test', email: 'owner@example.test', name: 'Owner', login: 'testuser', password: 'testpass',
    smtp: { host: '127.0.0.1', port: 2525, secure: false, requireTls: false },
    imap: { host: '127.0.0.1', port: server.server.address().port, secure: false, requireTls: false },
  }
  // Existing unread message proves baseline initializes without consuming it
  // or marking it read. Only newly arriving messages after baseline are polled.
  server.appendMessage(server.getMailbox('INBOX'), [], new Date(current).toUTCString(),
    rawMail('<old-inbox@example.test>', null, 'colleague@example.test', 'Existing unrelated mail', 'Already in the mailbox before setup.'))
  const store = new JsonStore(path.join(tempDir('dotmail-imap'), 'state.json'))
  const smtp = fakeSmtp()
  const engine = new DotmailEngine({
    store, smtp, inbox: new ImapInbox(), accountsList: ['imap-test'],
    resolveAccount: async id => id === 'imap-test' ? account : undefined, clock: () => current,
  })
  // Point the campaign at the account id used by this IMAP fixture.
  const created = await engine.createCampaign({
    accountId: 'imap-test', name: 'IMAP wire', subject: 'Table for {{name}} at {{venue}}',
    body: 'Hi {{name}}, a table at {{venue}}?', policy: { minSpacingMs: 0 },
  })
  await engine.addRecipients({ campaignId: created.id, recipients: [{ email: 'alice@example.test', name: 'Alice', variables: { venue: 'Moss' } }] })
  const c = created
  // Per-message first send + implicit second follow-up approval require wait.
  // Use separate campaigns: one initial, one follow-up to exercise both paths.
  // Baseline is first: no old mail processed, even though unread.
  const base = await engine.syncInbox({ accountId: 'imap-test' })
  assert.equal(base.baseline, true)
  assert.equal((await engine.listReplyJobs()).length, 0)
  await approveNext(engine, c.id)
  const sent = await engine.run({ campaignId: c.id })
  assert.equal(sent.sent.length, 1)
  const outboundId = sent.sent[0].messageId
  assert.ok(outboundId.startsWith('<dotmail.'))

  const later = new Date(Math.max(Date.now(), current) + 1000).toUTCString()
  const mailbox = server.getMailbox('INBOX')
  // Mutate the exact same mailbox used by Hoodiecrow's live connection.
  server.appendMessage(mailbox, [], later,
    rawMail('<alice-reply@example.test>', outboundId, 'Alice <alice@example.test>', 'Re: Table', 'Friday at 19:00 would be great.')
      .replace('To: owner@example.test', 'To: owner@example.test\r\nReply-To: spoofed-evil@example.test'))
  server.appendMessage(mailbox, [], later,
    rawMail('<auto-reply@example.test>', outboundId, 'alice@example.test', 'Automatic reply: out of office',
      'I am out of the office.', 'Auto-Submitted: auto-replied\r\n'))

  const r = await engine.syncInbox({ accountId: 'imap-test' })
  assert.equal(r.baseline, false)
  assert.equal(r.matched, 1)
  assert.equal(r.autoIgnored, 1)
  assert.equal(r.unmatched, 0)
  assert.equal(r.replies.length, 1)
  assert.equal((await engine.listReplyJobs()).length, 1)
  const jobs = await engine.listReplyJobs()
  const full = await engine.readReply({ replyId: jobs[0].id })
  assert.equal(full.from, 'alice@example.test')
  assert.match(full.text, /Friday at 19:00/)
  assert.equal(full.untrustedContent, true)
  // No repeat actions for the same message and no old inbox processed.
  const again = await engine.syncInbox({ accountId: 'imap-test' })
  assert.equal(again.matched, 0)
  assert.equal((await engine.listReplyJobs()).length, 1)
  // Nothing in this inbound path can send mail without explicit approval.
  assert.equal(smtp.sent.length, 1)

  // The preexisting unrelated message is still present and unread (we did not
  // modify its flags or delete it).
  const oldMessage = mailbox.messages.find(m => m.raw.includes('<old-inbox@example.test>'))
  assert.ok(oldMessage, 'pre-baseline message remains in INBOX')
  assert.equal((oldMessage.flags ?? []).includes('\\Seen'), false, 'pre-baseline unread message was not marked read')
})
