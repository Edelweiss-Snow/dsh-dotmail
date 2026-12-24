import test from 'node:test'
import assert from 'node:assert/strict'
import { makeEngine, campaignWithRecipients, account } from './helpers.js'
import { startBatchPump } from '../src/batch-pump.js'
import { createDotmailHttpHandler } from '../src/http.js'

const people = (n = 3) => Array.from({ length: n }, (_, i) => ({
  email: `p${i}@example.test`, name: `P${i}`, variables: { venue: 'Moss' },
}))

const waitFor = async (check, ms = 2000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (check()) return true
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  return Boolean(check())
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

test('batch approval: one ticket carries every draft, and editing any one of them invalidates it', async () => {
  const m = makeEngine()
  const c = await campaignWithRecipients(m.engine, people(), { approvalMode: 'batch', minSpacingMs: 0 })
  assert.equal(c.approvalMode, 'batch')
  assert.equal(c.pendingDrafts, 3)

  const ticket = await m.engine.buildApprovalTicket({ campaignId: c.id })
  assert.equal(ticket.mode, 'batch')
  assert.equal(ticket.count, 3)
  assert.equal(ticket.preview.length, 3)
  assert.equal(ticket.remainingDrafts, 0)
  assert.deepEqual(ticket.preview.map(p => p.to), ['p0@example.test', 'p1@example.test', 'p2@example.test'])

  // The old approval did not authorise a later edit to one letter of the batch.
  const stored = m.store.state.campaigns[c.id]
  const original = stored.messages[2].body
  stored.messages[2].body = `${original} Revised offer.`
  await assert.rejects(
    () => m.engine.recordApproval({ campaignId: c.id, digest: ticket.digest, approved: true }),
    error => error.code === 'APPROVAL_STALE',
  )
  assert.ok(stored.messages.every(message => message.status === 'draft'), 'a stale click approves nothing')

  stored.messages[2].body = original
  const approval = await m.engine.recordApproval({ campaignId: c.id, digest: ticket.digest, approved: true })
  assert.equal(approval.approved, 3)
  assert.ok(stored.messages.every(message => message.status === 'approved'))
  assert.equal(m.smtp.sent.length, 0, 'approval still sends nothing by itself')
  assert.equal((await m.engine.buildApprovalTicket({ campaignId: c.id })).empty, true)
})

test('batch pump delivers the rest after maxPerRun, one personal copy per recipient', async () => {
  const m = makeEngine()
  const note = '— 署名：{{owner}} 的邮件助手'
  await m.engine.updateAssistantSettings('test', { disclosure: true, disclosureText: note })
  const c = await campaignWithRecipients(m.engine, people(), { approvalMode: 'batch', minSpacingMs: 0, maxPerRun: 2 })
  const ticket = await m.engine.buildApprovalTicket({ campaignId: c.id })
  await m.engine.recordApproval({ campaignId: c.id, digest: ticket.digest, approved: true })

  const first = await m.engine.run({ campaignId: c.id })
  assert.equal(first.sent.length, 2)
  assert.equal(first.stoppedReason, 'max_per_run')

  const peeled = await m.engine.pumpBatchDeliveries()
  assert.equal(peeled.sent, 1)
  assert.deepEqual(m.smtp.sent.map(message => message.to), ['p0@example.test', 'p1@example.test', 'p2@example.test'])
  assert.ok(m.smtp.sent.every(message => message.body.includes('Moss') && message.body.endsWith(`\n\n${note}`)), 'each copy renders its own variables and appends the opted-in note verbatim')
  assert.ok(m.smtp.sent.every(message => !message.body.includes('本邮件由 AI 助手')), 'no retired fixed sentence is added')
  assert.equal((await m.engine.pumpBatchDeliveries()).sent, 0, 'nothing is sent twice')
})

test('batch pump observes spacing and pauses, then resumes within the stored policy', async () => {
  const m = makeEngine()
  const c = await campaignWithRecipients(m.engine, people(2), { approvalMode: 'batch', minSpacingMs: 30_000, maxPerRun: 5 })
  await m.engine.recordApproval({ campaignId: c.id, digest: (await m.engine.buildApprovalTicket({ campaignId: c.id })).digest, approved: true })

  const first = await m.engine.run({ campaignId: c.id })
  assert.equal(first.sent.length, 1)
  assert.equal(first.stoppedReason, 'spacing')
  m.advance(29_999)
  assert.equal((await m.engine.pumpBatchDeliveries()).sent, 0, 'the spacing gap is held')

  await m.engine.setAccountPaused({ accountId: 'test', paused: true })
  m.advance(30_000)
  assert.equal((await m.engine.pumpBatchDeliveries()).sent, 0, 'a paused account sends nothing')
  assert.equal(m.smtp.sent.length, 1)

  await m.engine.setAccountPaused({ accountId: 'test', paused: false })
  assert.equal((await m.engine.pumpBatchDeliveries()).sent, 1)
  assert.equal(m.smtp.sent.length, 2)
  assert.equal((await m.engine.pumpBatchDeliveries()).sent, 0)
})

test('batch pump cannot exceed the account daily limit, and cancelled batches stop for good', async () => {
  const m = makeEngine({ defaultAccount: account({ limits: { dailyLimit: 2, minSpacingMs: 0 } }) })
  const c = await campaignWithRecipients(m.engine, people(4), { approvalMode: 'batch', minSpacingMs: 0, maxPerRun: 5 })
  await m.engine.recordApproval({ campaignId: c.id, digest: (await m.engine.buildApprovalTicket({ campaignId: c.id })).digest, approved: true })

  const first = await m.engine.run({ campaignId: c.id })
  assert.equal(first.sent.length, 2)
  assert.equal(first.stoppedReason, 'daily_limit')
  assert.equal((await m.engine.pumpBatchDeliveries()).sent, 0, 'quota is enforced by the pump too')
  m.advance(60 * 60 * 1000)
  assert.equal((await m.engine.pumpBatchDeliveries()).sent, 0, 'the same UTC day stays capped')

  await m.engine.cancelCampaign({ campaignId: c.id })
  m.advance(24 * 60 * 60 * 1000)
  assert.equal((await m.engine.pumpBatchDeliveries()).sent, 0)
  assert.equal(m.smtp.sent.length, 2)
  const detail = await m.engine.getCampaign({ campaignId: c.id, includeMessages: true })
  assert.equal(detail.status, 'cancelled')
  assert.ok(detail.messages.filter(message => message.status === 'cancelled').length >= 2)
})

test('legacy stored batch policies do not restart on upgrade; only newly marked bulk campaigns use batch mode', async () => {
  const m = makeEngine()
  const c = await campaignWithRecipients(m.engine, people(2), { approvalMode: 'batch', minSpacingMs: 0, maxPerRun: 5 })
  const stored = m.store.state.campaigns[c.id]
  assert.equal(stored.batchSending, true, 'a freshly created bulk campaign carries the new-version marker')
  await m.engine.recordApproval({ campaignId: c.id, digest: (await m.engine.buildApprovalTicket({ campaignId: c.id })).digest, approved: true })

  // Simulate a row left by the version where batch mode had been retired:
  // the policy still says batch, but there is no explicit current marker.
  delete stored.batchSending
  assert.equal((await m.engine.pumpBatchDeliveries()).sent, 0, 'an old approved bulk campaign must not auto-send after upgrade')
  assert.equal(m.smtp.sent.length, 0)
  const ticket = await m.engine.buildApprovalTicket({ campaignId: c.id })
  assert.equal(ticket.mode, 'per_message')
  assert.equal(ticket.empty, true, 'the pending legacy drafts wait for a fresh human request rather than auto-delivery')
})

test('the pump never advances a per-message campaign: its approved draft waits for an explicit run', async () => {
  const m = makeEngine()
  const c = await campaignWithRecipients(m.engine, people(2), { minSpacingMs: 0, maxPerRun: 5 })
  assert.equal(c.approvalMode, 'per_message')
  const ticket = await m.engine.buildApprovalTicket({ campaignId: c.id })
  await m.engine.recordApproval({ campaignId: c.id, digest: ticket.digest, approved: true })

  const pumped = await m.engine.pumpBatchDeliveries()
  assert.deepEqual(pumped.campaigns, [])
  assert.equal(pumped.sent, 0)
  assert.equal(m.smtp.sent.length, 0, 'one-click bulk approval must not leak into per-message campaigns')
  const run = await m.engine.run({ campaignId: c.id })
  assert.equal(run.sent.length, 1)
})

test('startBatchPump keeps an approved batch moving and stops cleanly on dispose', async () => {
  const m = makeEngine()
  const c = await campaignWithRecipients(m.engine, people(2), { approvalMode: 'batch', minSpacingMs: 0, maxPerRun: 1 })
  await m.engine.recordApproval({ campaignId: c.id, digest: (await m.engine.buildApprovalTicket({ campaignId: c.id })).digest, approved: true })
  assert.equal((await m.engine.run({ campaignId: c.id })).sent.length, 1)

  const stop = startBatchPump(m.engine, { everyMs: 5, logger: () => {} })
  try {
    assert.equal(await waitFor(() => m.smtp.sent.length === 2), true, 'the timer delivered the last approved message')
  } finally {
    stop()
  }
  const settled = m.smtp.sent.length
  await sleep(35)
  assert.equal(m.smtp.sent.length, settled, 'a stopped pump runs no more ticks')
  assert.equal(settled, 2)
})

test('startBatchPump logs a failing tick and keeps scheduling rather than dying', async () => {
  let calls = 0
  const logs = []
  const stop = startBatchPump({
    async pumpBatchDeliveries() {
      calls += 1
      if (calls === 1) throw new Error('tick boom')
    },
  }, { everyMs: 5, logger: message => logs.push(message) })
  try {
    assert.equal(await waitFor(() => calls >= 3), true, 'a failed tick did not stop the timer')
    assert.ok(logs.some(line => line.includes('tick boom')))
    assert.match(logs[0], /\[dotmail\] batch send tick failed/)
  } finally {
    stop()
  }
  const atStop = calls
  await sleep(25)
  assert.ok(calls <= atStop + 1, 'no fresh ticks scheduled after stop')
})

// ---- HTTP bulk-send route: the human click is this route's whole approval ----

function fakeRes() {
  return {
    statusCode: 0, headers: {}, body: '', writableEnded: false, headersSent: false,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v },
    end(body) { this.body = body ?? ''; this.writableEnded = true; this.headersSent = true },
  }
}

function fakeReq({ method = 'POST', body } = {}) {
  return {
    method, url: '/api/dotmail/campaigns/batch-send',
    headers: { host: '127.0.0.1:57901', 'content-type': 'application/json' },
    async *[Symbol.asyncIterator]() {
      if (body !== undefined) yield Buffer.from(JSON.stringify(body))
    },
  }
}

async function post(handler, body) {
  const res = fakeRes()
  await handler(fakeReq({ body }), res)
  return { status: res.statusCode, json: JSON.parse(res.body) }
}

const baseSend = {
  accountId: 'test', name: 'Bulk invite', subject: 'Hi {{name}}', body: 'Hello {{name}} from {{venue}}, reply STOP to opt out.',
  recipients: people(), policy: { approvalMode: 'per_message', minSpacingMs: 0, maxPerRun: 1 },
}

test('POST campaigns/batch-send forces batch mode, approves everyone, and starts paced delivery', async () => {
  const m = makeEngine()
  const handler = createDotmailHttpHandler({ engine: m.engine, configuredAccountIds: ['test'] })
  const { status, json } = await post(handler, baseSend)
  assert.equal(status, 200, JSON.stringify(json))
  assert.equal(json.ok, true)
  assert.equal(json.data.approved, 3)
  assert.equal(json.data.added.length, 3)
  assert.equal(json.data.run.sent.length, 1, 'maxPerRun is respected on the first run')
  assert.equal(m.smtp.sent.length, 1)

  const detail = await m.engine.getCampaign({ campaignId: json.data.campaignId, includeMessages: true })
  assert.equal(detail.approvalMode, 'batch', 'the route cannot be used to silently batch-approve a per-message campaign')
  assert.equal(detail.status, 'active')
  assert.ok(detail.messages.every(message => ['approved', 'sent'].includes(message.status)))

  m.advance(60_000)
  assert.equal((await m.engine.pumpBatchDeliveries()).sent, 1, 'each pump call still spends at most maxPerRun')
  assert.equal((await m.engine.pumpBatchDeliveries()).sent, 1)
  assert.equal(m.smtp.sent.length, 3, 'the rest is the same approved batch, delivered in the background')
  assert.deepEqual(m.smtp.sent.map(message => message.to).sort(), ['p0@example.test', 'p1@example.test', 'p2@example.test'])
})

test('POST campaigns/batch-send skips suppressed recipients; an all-skipped click cancels the empty campaign', async () => {
  const m = makeEngine()
  await m.engine.suppress({ accountId: 'test', email: 'p0@example.test', reason: 'manual' })
  const handler = createDotmailHttpHandler({ engine: m.engine, configuredAccountIds: ['test'] })
  const first = await post(handler, baseSend)
  assert.equal(first.status, 200, JSON.stringify(first.json))
  assert.equal(first.json.data.approved, 2)
  assert.deepEqual(first.json.data.skipped.map(skip => [skip.email, skip.reason]), [['p0@example.test', 'suppressed']])

  const skipped = (await m.engine.getCampaign({ campaignId: first.json.data.campaignId, includeMessages: true })).messages
  assert.ok(skipped.every(message => message.email !== 'p0@example.test'), 'suppressed recipient gets no draft at all')

  const second = await post(handler, { ...baseSend, recipients: [{ email: 'p0@example.test', name: 'P0', variables: { venue: 'Moss' } }] })
  assert.equal(second.status, 200, JSON.stringify(second.json))
  assert.equal(second.json.data.approved, 0)
  assert.equal(second.json.data.cancelled, true)
  assert.deepEqual(second.json.data.skipped, [{ email: 'p0@example.test', reason: 'suppressed' }])
  const empty = await m.engine.getCampaign({ campaignId: second.json.data.campaignId, includeMessages: true })
  assert.equal(empty.status, 'cancelled', 'nothing lingers as an approvable campaign')
  assert.equal(empty.pendingDrafts, 0)
  assert.equal(m.smtp.sent.length, 1, "only the first campaign's first paced letter went out")
})

test('POST campaigns/batch-send refuses an invalid recipient list before creating or approving anything', async () => {
  const m = makeEngine()
  const handler = createDotmailHttpHandler({ engine: m.engine, configuredAccountIds: ['test'] })

  const empty = await post(handler, { ...baseSend, recipients: [] })
  assert.equal(empty.status, 400)
  assert.equal(empty.json.error.code, 'INVALID_INPUT')
  assert.equal(Object.keys(m.store.state.campaigns).length, 0)

  const badPolicy = await post(handler, { ...baseSend, policy: [] })
  assert.equal(badPolicy.status, 400)
  assert.equal(badPolicy.json.error.code, 'INVALID_POLICY')
  assert.equal(Object.keys(m.store.state.campaigns).length, 0)

  // A missing template variable is found while rendering: the half-built
  // campaign must be cancelled, never left approvable.
  const missing = await post(handler, {
    ...baseSend, subject: 'Hi {{name}} from {{missing_place}}',
    recipients: [{ email: 'p0@example.test', name: 'P0', variables: { venue: 'Moss' } }],
  })
  assert.equal(missing.status, 400)
  assert.equal(missing.json.error.code, 'MISSING_VARIABLE')
  const campaigns = Object.values(m.store.state.campaigns)
  assert.equal(campaigns.length, 1)
  assert.equal(campaigns[0].cancelled, true)
  assert.ok(Object.values(campaigns[0].messages).every(message => message.status !== 'approved' && message.status !== 'draft'))
  assert.equal(m.smtp.sent.length, 0)
})
