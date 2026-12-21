import test from 'node:test'
import assert from 'node:assert/strict'
import { makeEngine, incoming, fakeComposer, coverWithRule } from './helpers.js'

/**
 * "Why is this letter just sitting there?" must be answerable from the panel.
 * Every path that does not answer says why, and the answer is cleared once a
 * reply actually leaves.
 */

const BOSS = 'boss@example.test'

async function withInbound(m, message) {
  await m.engine.syncInbox({ accountId: 'test' })
  m.inbox.messages.push(message)
  return m.engine.syncInbox({ accountId: 'test' })
}

async function detail(m) {
  const task = m.engine.listTasks({})[0]
  return m.engine.readTask({ taskId: task.id })
}

test('"wait for me" says so instead of leaving the letter unexplained', async () => {
  const m = makeEngine({ composer: fakeComposer() })
  await m.engine.updateSettings({ replyMode: 'manual' })
  await withInbound(m, incoming({ uid: 91 }))

  const task = await detail(m)
  assert.equal(task.status, 'new')
  assert.equal(task.waitingReason, 'manual')
  assert.equal(task.replyBody, null)
})

test('machine mail is explained as machine mail, not as a failure', async () => {
  const m = makeEngine({ composer: fakeComposer() })
  await m.engine.updateSettings({ replyMode: 'review' })
  // A rule broad enough to match a shop's newsletter; machine mail is still
  // checked first, which is what this test is about.
  await m.engine.saveRule({ subjectContains: '特惠', instruction: '应下来' })
  await withInbound(m, incoming({
    uid: 92, from: [{ address: 'news@shop.example.test', name: '' }],
    subject: '本周特惠', automatedHints: 'newsletter',
  }))

  const task = await detail(m)
  assert.equal(task.waitingReason, 'bulk')
  assert.equal(task.lastError, null)
})

test('a model that cannot answer is recorded with its code', async () => {
  const m = makeEngine({ composer: fakeComposer({ fail: true }) })
  await m.engine.updateSettings({ replyMode: 'review', trustedSenders: [BOSS] })
  await coverWithRule(m.engine, [BOSS])
  await withInbound(m, incoming({ uid: 93, from: [{ address: BOSS, name: '' }] }))

  const task = await detail(m)
  assert.equal(task.waitingReason, 'compose_failed')
  assert.equal(task.lastError.code, 'COMPOSE_FAILED')
})

test('a refusal from the mail server is marked as a send failure', async () => {
  const m = makeEngine({
    composer: fakeComposer({ body: '好的。' }),
    smtp: { sent: [], async send() { throw Object.assign(new Error('550 rejected'), { code: 'SEND_NOT_ACCEPTED' }) } },
  })
  await m.engine.updateSettings({ replyMode: 'review', trustedSenders: [BOSS] })
  await coverWithRule(m.engine, [BOSS])
  await withInbound(m, incoming({ uid: 94, from: [{ address: BOSS, name: '' }] }))

  const task = await detail(m)
  assert.equal(task.status, 'new')
  assert.equal(task.waitingReason, 'send_failed')
  assert.equal(task.lastError.code, 'SEND_NOT_ACCEPTED')
})

test('once a reply leaves, the reason is cleared and the answer is visible', async () => {
  const m = makeEngine({ composer: fakeComposer({ body: '周五两位，记下了。' }) })
  await m.engine.updateSettings({ replyMode: 'review', trustedSenders: [BOSS] })
  await coverWithRule(m.engine, [BOSS])
  await withInbound(m, incoming({ uid: 95, from: [{ address: BOSS, name: '' }] }))

  const task = await detail(m)
  assert.equal(task.status, 'replied')
  assert.equal(task.waitingReason, null)
  assert.equal(task.lastError, null)
  assert.match(task.replyBody, /周五两位/)
})

test('the list view carries the same reason, so the row can show it', async () => {
  const m = makeEngine({ composer: fakeComposer() })
  await m.engine.updateSettings({ replyMode: 'manual' })
  await withInbound(m, incoming({ uid: 96 }))
  const row = m.engine.listTasks({})[0]
  assert.equal(row.waitingReason, 'manual')
})
