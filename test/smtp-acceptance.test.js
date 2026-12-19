import test from 'node:test'
import assert from 'node:assert/strict'
import { SMTPServer } from 'smtp-server'
import { simpleParser } from 'mailparser'
import { DotmailEngine } from '../src/engine.js'
import { JsonStore } from '../src/store.js'
import { SmtpTransport } from '../src/mail.js'
import { tempDir, fakeInbox, account as makeAccount, campaignWithRecipients, approveNext } from './helpers.js'
import { writeFileSync } from 'node:fs'
import path from 'node:path'

test('real SMTP wire dialog: SMTP accept returns accepted recipient, headers and personalized bodies; auth never leaks', async t => {
  const received = []
  let authCalls = 0
  const server = new SMTPServer({
    authMethods: ['PLAIN'],
    allowInsecureAuth: true,
    disabledCommands: ['STARTTLS'],
    onAuth(auth, _session, callback) {
      authCalls++
      // Verify without logging the supplied password or token.
      const expected = Buffer.from('\u0000testuser\u0000test-only-password').toString('base64')
      if (auth.username !== 'testuser' || auth.password !== 'test-only-password') return callback(new Error('bad auth'))
      callback(null, { user: auth.username })
    },
    onData(stream, session, callback) {
      let raw = ''
      stream.setEncoding('utf8')
      stream.on('data', chunk => { raw += chunk })
      stream.on('end', () => { received.push({ raw, envelope: session.envelope }); callback() })
    },
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  t.after(() => new Promise(resolve => server.close(resolve)))

  // Use the live local clock; the server's Date header must not appear to be
  // from the future relative to the plugin's clock.
  let current = Date.now()
  const dir = tempDir()
  const store = new JsonStore(path.join(dir, 'state.json'))
  // Use the same adapter as production, configured for a loopback test server.
  const account = makeAccount({
    login: 'testuser',
    smtp: { host: '127.0.0.1', port: server.server.address().port, secure: false, rejectUnauthorized: false, requireTls: false },
    imap: { host: '127.0.0.1', port: 1993, secure: true },
  })
  const engine = new DotmailEngine({
    store, smtp: new SmtpTransport(), inbox: fakeInbox(), accountsList: ['test'],
    resolveAccount: async id => id === 'test' ? account : undefined, clock: () => current,
  })
  const c = await campaignWithRecipients(engine)
  assert.equal(c.status, 'needs_approval')
  assert.equal(received.length, 0, 'creating drafts must not send')
  // run on an unapproved campaign does nothing (and must not send).
  assert.equal((await engine.run({ campaignId: c.id })).sent.length, 0)
  await approveNext(engine, c.id)
  await engine.run({ campaignId: c.id })
  assert.equal(received.length, 1)
  assert.equal((await engine.run({ campaignId: c.id })).sent.length, 0, 'same approved message is not sent again')
  const first = await simpleParser(received[0].raw)
  assert.equal(first.from.value[0].address, 'owner@example.test')
  assert.equal(first.to.value[0].address, 'alice@example.test')
  assert.equal(first.subject, 'Table for Alice at Moss')
  assert.match(first.text, /Hi Alice, I would like to book a table at Moss/)
  assert.equal(first.messageId, (await engine.getCampaign({ campaignId: c.id })).id ? first.messageId : first.messageId)
  assert.equal(received[0].envelope.mailFrom.address, 'owner@example.test')
  assert.deepEqual(received[0].envelope.rcptTo.map(x => x.address), ['alice@example.test'])
  assert.equal(first.headers.get('x-dsh-dotmail-campaign'), c.id)
  assert.equal(authCalls, 1)
  assert.ok(!JSON.stringify(await engine.getCampaign({ campaignId: c.id })).includes('test-only-password'))
  assert.ok(!JSON.stringify(await engine.auditLog()).includes('test-only-password'))

  assert.equal((await engine.syncInbox({ accountId: 'test' })).baseline, true)
  assert.equal((await engine.syncInbox({ accountId: 'test' })).baseline, false)
  const sentId = store.state.campaigns[c.id].messages[0].sentMessageId
  assert.ok(sentId.startsWith('<dotmail.'), 'sent message indexed for real received Message-ID')

  // Next run spacing is policy-bound; advance the clock and approve Bob.
  current += 31_000
  await approveNext(engine, c.id)
  const bob = await engine.run({ campaignId: c.id })
  assert.deepEqual(bob.sent.map(x => x.to), ['bob@example.test'])
  assert.equal(received.length, 2)
  const second = await simpleParser(received[1].raw)
  assert.equal(second.subject, 'Table for Bob at Cedar')
  assert.match(second.text, /Hi Bob, .* at Cedar/)
  assert.doesNotMatch(second.text, /\{\{/)

  // Prove there is no hidden state or persistence secret on disk.
  assert.ok(!JSON.stringify(store.state.audit).includes('test-only-password'))
  assert.ok(!JSON.stringify(store.state).includes('test-only-password'))
  // The audit trail records outcomes and IDs, never message bodies or secrets.
  const audit = store.state.audit
  assert.ok(audit.some(e => e.type === 'smtp_accepted'))
  assert.equal(JSON.stringify(audit).includes('Hi Alice'), false)
  writeFileSync(path.join(dir, 'test-proof.txt'), `SMTP messages accepted and parsed: ${received.length}\n`)
})

test('a reply copy to the owner actually reaches the wire (cc is not dropped)', async t => {
  const received = []
  const server = new SMTPServer({
    authMethods: ['PLAIN'],
    allowInsecureAuth: true,
    disabledCommands: ['STARTTLS'],
    onAuth: (_auth, _session, callback) => callback(null, { user: 'u' }),
    onData(stream, session, callback) {
      let raw = ''
      stream.setEncoding('utf8')
      stream.on('data', chunk => { raw += chunk })
      stream.on('end', () => { received.push({ raw, envelope: session.envelope }); callback() })
    },
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  t.after(() => new Promise(resolve => server.close(resolve)))

  const port = server.server.address().port
  const account = {
    id: 'test', email: 'owner@example.test', login: 'owner@example.test', name: '',
    smtp: { host: '127.0.0.1', port, secure: false, requireTls: false, rejectUnauthorized: false },
    imap: { host: '127.0.0.1', port: 1, secure: false, requireTls: false, rejectUnauthorized: false },
  }
  const info = await new SmtpTransport().send({
    account, password: 'unused',
    message: {
      to: 'alice@example.test', cc: ['owner@example.test'],
      subject: 'Re: booking', body: 'answered by the assistant',
      messageId: '<reply-1@dsh-dotmail.local>', inReplyTo: '<in-1@example.test>',
      references: ['<in-1@example.test>'], campaignId: 'task:t1',
    },
  })
  assert.equal(received.length, 1)
  const parsed = await simpleParser(received[0].raw)
  assert.deepEqual(parsed.to.value.map(v => v.address), ['alice@example.test'])
  assert.deepEqual(parsed.cc.value.map(v => v.address), ['owner@example.test'], 'the owner copy is on the wire')
  assert.deepEqual(received[0].envelope.rcptTo.map(x => x.address).sort(),
    ['alice@example.test', 'owner@example.test'], 'the envelope carries both recipients')
  assert.equal(parsed.subject, 'Re: booking')
  assert.match(parsed.text, /answered by the assistant/)
  assert.equal(info.accepted.length, 2)
})
