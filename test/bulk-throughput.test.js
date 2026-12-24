import test from 'node:test'
import assert from 'node:assert/strict'
import { DotmailEngine } from '../src/engine.js'
import { JsonStore } from '../src/store.js'
import { SmtpTransport } from '../src/mail.js'
import { makeEngine, tempDir, account } from './helpers.js'
import path from 'node:path'
import { SMTPServer } from 'smtp-server'

const people = n => Array.from({ length: n }, (_, i) => ({ email: `bulk${i}@example.test`, name: `Bulk ${i}` }))

function delayedSmtp(delayMs) {
  const stats = { sent: [], active: 0, maxActive: 0 }
  return {
    stats,
    async send({ account: acct, message }) {
      stats.active += 1
      stats.maxActive = Math.max(stats.maxActive, stats.active)
      await new Promise(resolve => setTimeout(resolve, delayMs))
      stats.sent.push({ from: acct.email, ...message })
      stats.active -= 1
      const list = value => (Array.isArray(value) ? value : value === undefined ? [] : [value])
      return {
        accepted: [...list(message.to), ...list(message.cc)],
        rejected: [], response: '250 2.0.0 queued (delayed fake)', messageId: message.messageId,
      }
    },
  }
}

test('new bulk campaigns have no per-run ceiling and the account default inherits thousands of recipients per day', async () => {
  const m = makeEngine({
    defaultAccount: account({ limits: { dailyLimit: 100, minSpacingMs: 0, concurrency: 16 } }),
  })
  const created = await m.engine.createCampaign({
    accountId: 'test', name: 'Default bulk', subject: 'Hi {{name}}', body: 'Hello {{name}}',
    policy: { approvalMode: 'batch' },
  })
  assert.equal(created.policy.maxPerRun, null)
  assert.equal(created.policy.dailyLimit, null)
  assert.equal(created.policy.minSpacingMs, null)
  await m.engine.addRecipients({ campaignId: created.id, recipients: people(25) })
  const ticket = await m.engine.buildApprovalTicket({ campaignId: created.id })
  await m.engine.recordApproval({ campaignId: created.id, digest: ticket.digest, approved: true })

  // One invocation deliberately hosts a bounded concurrent wave, but the
  // background pump must not stop at the old five-per-run policy. More than
  // the retired 20/day account default also gets through.
  for (let i = 0; i < 10; i++) {
    await m.engine.pumpBatchDeliveries()
    if (m.smtp.sent.length === 25) break
  }
  assert.equal(m.smtp.sent.length, 25)
  const detail = await m.engine.getCampaign({ campaignId: created.id })
  assert.equal(detail.counts.sent, 25)
  assert.equal(detail.counts.approved ?? 0, 0)
})

test('a 5000-recipient campaign is accepted and delivered concurrently without duplicates', async () => {
  const OUT = 5000
  const smtp = delayedSmtp(2)
  const m = makeEngine({
    defaultAccount: account({ limits: { dailyLimit: 20000, minSpacingMs: 0, concurrency: 16 } }),
    smtp,
  })
  const created = await m.engine.createCampaign({
    accountId: 'test', name: 'Five thousand', subject: 'Hello {{name}}', body: 'Hi {{name}}, this is a bulk note.',
    policy: { approvalMode: 'batch' },
  })
  const added = await m.engine.addRecipients({ campaignId: created.id, recipients: people(OUT) })
  assert.equal(added.added.length, OUT)
  const ticket = await m.engine.buildApprovalTicket({ campaignId: created.id })
  assert.equal(ticket.count, OUT)
  assert.equal(ticket.preview.length, 20, 'the approval card previews 20, but its manifest covers all 5000')
  await m.engine.recordApproval({ campaignId: created.id, digest: ticket.digest, approved: true })

  // Keep the throughput assertion about delivery, not machine-specific fsync
  // speed. Persistence is covered by the smaller campaign above and by the
  // byte-for-byte store tests elsewhere.
  m.store.commit = () => {}
  const started = Date.now()
  let waves = 0
  while (smtp.stats.sent.length < OUT && waves < 1000) {
    await m.engine.pumpBatchDeliveries()
    waves += 1
  }
  const elapsed = Date.now() - started
  assert.equal(smtp.stats.sent.length, OUT)
  assert.equal(new Set(smtp.stats.sent.map(x => x.to)).size, OUT)
  assert.ok(smtp.stats.maxActive > 1, 'delivery must actually overlap SMTP calls')
  assert.equal(smtp.stats.active, 0)
  assert.ok(elapsed < 10 * 60 * 1000, `5000 messages should finish within ten minutes even with a slow fake server (took ${elapsed} ms)`)
  const detail = await m.engine.getCampaign({ campaignId: created.id })
  assert.equal(detail.counts.sent, OUT)
  assert.equal(detail.counts.approved ?? 0, 0)
  assert.equal((await m.engine.pumpBatchDeliveries()).sent, 0, 'no second copy is sent')
})

test('old untouched panel limits migrate once; custom limits are not widened', () => {
  const dir = tempDir('dotmail-limits')
  const file = path.join(dir, 'state.json')
  const first = new JsonStore(file)
  first.state.uiAccounts = {
    legacy: { id: 'legacy', email: 'legacy@example.test', limits: { dailyLimit: 20, minSpacingMs: 30000 } },
    custom: { id: 'custom', email: 'custom@example.test', limits: { dailyLimit: 80, minSpacingMs: 15000 } },
  }
  first.commit()
  const store = new JsonStore(file)
  new DotmailEngine({
    store, smtp: {}, inbox: {}, accountsList: [], resolveAccount: async () => undefined, clock: () => Date.UTC(2026, 11, 24, 9),
  })
  assert.deepEqual(store.state.uiAccounts.legacy.limits, { dailyLimit: 20000, minSpacingMs: 0, concurrency: 16 })
  assert.deepEqual(store.state.uiAccounts.custom.limits, { dailyLimit: 80, minSpacingMs: 15000, concurrency: 16 })
  assert.ok(store.state.audit.some(entry => entry.type === 'account_limits_migrated'))
})

test('recipient and campaign guards allow 5000 but still fail closed well above that', async () => {
  const m = makeEngine()
  const c = await m.engine.createCampaign({
    accountId: 'test', name: 'Limits', subject: 'Hi', body: 'Hello', policy: { approvalMode: 'batch' },
  })
  await assert.rejects(
    () => m.engine.addRecipients({ campaignId: c.id, recipients: people(20001) }),
    error => error.code === 'INVALID_INPUT',
  )
  await assert.rejects(
    () => m.engine.createCampaign({
      accountId: 'test', name: 'Bad policy', subject: 'Hi', body: 'Hello', policy: { approvalMode: 'batch', dailyLimit: 0 },
    }),
    error => error.code === 'INVALID_POLICY',
  )
  await assert.rejects(
    () => m.engine.createCampaign({
      accountId: 'test', name: 'Bad concurrency', subject: 'Hi', body: 'Hello', policy: { approvalMode: 'batch', maxPerRun: 1000001 },
    }),
    error => error.code === 'INVALID_POLICY',
  )
})

test('real SMTP pooled transport overlaps sends and reuses connections with a fixed cap', async t => {
  let authCalls = 0
  const received = []
  const server = new SMTPServer({
    authMethods: ['PLAIN'], allowInsecureAuth: true, disabledCommands: ['STARTTLS'], maxClients: 20,
    onAuth: (_auth, _session, callback) => { authCalls++; callback(null, { user: 'u' }) },
    onData(stream, session, callback) {
      let raw = ''
      stream.setEncoding('utf8')
      stream.on('data', chunk => { raw += chunk })
      stream.on('end', () => { received.push({ raw, count: session.envelope.rcptTo.length }); callback() })
    },
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const transport = new SmtpTransport()
  t.after(async () => {
    transport.close()
    await new Promise(resolve => server.close(resolve))
  })
  const acct = account({
    limits: { dailyLimit: 20000, minSpacingMs: 0, concurrency: 4 },
    smtp: { host: '127.0.0.1', port: server.server.address().port, secure: false, requireTls: false, rejectUnauthorized: false },
  })
  const results = await Promise.all(Array.from({ length: 8 }, (_, i) => transport.send({
    account: acct, password: 'test-only-password',
    message: {
      to: `bulk${i}@example.test`, subject: 'Concurrent', body: `hello ${i}`,
      messageId: `<pool-${i}@dsh-dotmail.local>`, campaignId: 'cmp_pool',
    },
  })))
  assert.equal(results.length, 8)
  assert.equal(received.length, 8)
  assert.equal(received.reduce((n, x) => n + x.count, 0), 8, 'each envelope carries only its own recipient')
  assert.ok(authCalls >= 1 && authCalls <= 4, `pool must cap simultaneous SMTP sessions (auth calls: ${authCalls})`)
  assert.ok(authCalls < 8, 'connections are reused inside the warm pool')
})
