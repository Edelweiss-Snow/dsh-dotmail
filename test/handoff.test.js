import test from 'node:test'
import assert from 'node:assert/strict'
import { makeEngine, incoming, fakeComposer, coverWithRule } from './helpers.js'

/**
 * Dotmail's three hand-off shapes. The shape decides the recipients of the
 * answer, and only the owner's own mail can ever fan out to other people.
 *
 * In these tests `owner@example.test` is the assistant's own mailbox;
 * `boss@example.test` is the human who owns it and is listed as a trusted
 * sender, so their mail counts as an instruction.
 */

const BOSS = 'boss@example.test'

async function withInbound(m, message) {
  await m.engine.syncInbox({ accountId: 'test' })
  m.inbox.messages.push(message)
  return m.engine.syncInbox({ accountId: 'test' })
}

async function ready(overrides = {}) {
  const composer = fakeComposer({ body: '好的，我记下了。' })
  const m = makeEngine({ composer })
  await m.engine.updateSettings({ replyMode: 'review', trustedSenders: [BOSS] })
  // The owner's own mail is the authorising instruction; without one the
  // assistant would wait, which is the point of review mode.
  await coverWithRule(m.engine, [BOSS])
  Object.assign(m, overrides)
  return m
}

test('direct hand-off: the owner writes to the assistant, the answer stays with them', async () => {
  const m = await ready()
  await withInbound(m, incoming({
    uid: 31, from: [{ address: BOSS, name: 'Boss' }],
    to: [{ address: 'owner@example.test', name: '' }], cc: [],
    subject: '帮我订位', text: '周五两位',
  }))

  assert.equal(m.smtp.sent.length, 1)
  assert.deepEqual(m.smtp.sent[0].to, [BOSS])
  assert.deepEqual(m.smtp.sent[0].cc, ['owner@example.test'], 'the assistant keeps a copy for its own record')
  const task = m.engine.listTasks({})[0]
  assert.equal(task.handoff, 'direct')
})

test('cc hand-off: the owner copies the assistant on a thread, everyone on it gets the answer', async () => {
  const m = await ready()
  await withInbound(m, incoming({
    uid: 32, from: [{ address: BOSS, name: 'Boss' }],
    to: [{ address: 'alice@example.test', name: 'Alice' }],
    cc: [{ address: 'owner@example.test', name: '' }],
    subject: '周五的位子', text: '麻烦确认一下',
  }))

  assert.equal(m.smtp.sent.length, 1)
  assert.deepEqual(m.smtp.sent[0].to, [BOSS, 'alice@example.test'])
  assert.deepEqual(m.smtp.sent[0].cc ?? [], [], 'the assistant address is never one of its own recipients')
  assert.equal(m.engine.listTasks({})[0].handoff, 'cc')
  assert.deepEqual(m.engine.listTasks({})[0].replyTo, [BOSS, 'alice@example.test'])

  const audit = await m.engine.auditLog({ limit: 20 })
  const replied = audit.find(a => a.type === 'task_replied')
  assert.equal(replied.handoff, 'cc')
  assert.match(replied.to, /alice@example\.test/)
})

test('forwarded mail: people quoted in the body never become recipients', async () => {
  const m = await ready()
  await withInbound(m, incoming({
    uid: 33, from: [{ address: BOSS, name: 'Boss' }],
    to: [{ address: 'owner@example.test', name: '' }], cc: [],
    subject: 'Fwd: 报价对比',
    text: 'bob@example.test 写道：\n> 我们这边的报价是 1200 元。\n请对比一下。',
  }))

  assert.equal(m.smtp.sent.length, 1)
  assert.deepEqual(m.smtp.sent[0].to, [BOSS])
  assert.ok(!JSON.stringify(m.smtp.sent[0]).includes('bob@example.test'), 'nobody from the quoted body is mailed')
})

test('a stranger cannot widen the recipients, even with others on the thread', async () => {
  const m = makeEngine({ composer: fakeComposer({ body: '收到。' }) })
  await m.engine.updateSettings({ replyMode: 'review' })
  await m.engine.saveRule({ from: 'stranger@example.test', instruction: '这类信先应下来。' })
  await withInbound(m, incoming({
    uid: 34, from: [{ address: 'stranger@example.test', name: '' }],
    to: [{ address: 'owner@example.test', name: '' }, { address: 'colleague@example.test', name: '' }],
    cc: [], subject: '合作', text: '你好',
  }))

  assert.equal(m.smtp.sent.length, 1)
  assert.deepEqual(m.smtp.sent[0].to, ['stranger@example.test'], 'only the sender is answered')
  assert.deepEqual(m.smtp.sent[0].cc, ['owner@example.test'])
  assert.equal(m.engine.listTasks({})[0].handoff, 'material')
})

test('a blocked participant is dropped from a cc hand-off instead of being mailed', async () => {
  const m = await ready()
  await m.engine.suppress({ accountId: 'test', email: 'alice@example.test', reason: 'recipient opted out' })
  await withInbound(m, incoming({
    uid: 35, from: [{ address: BOSS, name: '' }],
    to: [{ address: 'alice@example.test', name: '' }],
    cc: [{ address: 'owner@example.test', name: '' }],
    subject: '抄送交办', text: '确认一下',
  }))

  assert.equal(m.smtp.sent.length, 1)
  assert.deepEqual(m.smtp.sent[0].to, [BOSS], 'the opted-out recipient is not mailed again')
})

test('a thread too large to answer falls back to the owner instead of broadcasting', async () => {
  const m = await ready()
  const many = Array.from({ length: 9 }, (_, i) => ({ address: `p${i}@example.test`, name: '' }))
  await withInbound(m, incoming({
    uid: 36, from: [{ address: BOSS, name: '' }],
    to: many, cc: [{ address: 'owner@example.test', name: '' }],
    subject: '大群', text: '在吗',
  }))

  assert.equal(m.smtp.sent.length, 1)
  assert.deepEqual(m.smtp.sent[0].to, [BOSS], 'nine people is a broadcast, not an answer')
})
