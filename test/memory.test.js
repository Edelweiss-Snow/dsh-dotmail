import test from 'node:test'
import assert from 'node:assert/strict'
import { makeEngine, incoming, fakeComposer, coverWithRule } from './helpers.js'

/**
 * Context for one reply means this exchange, not a general memory: the letters
 * earlier in the same thread (same subject, same person) and what the assistant
 * already answered. Two different subjects with the same person stay separate,
 * because mixing them is how an assistant answers the wrong question.
 */

const BOSS = 'boss@example.test'

async function mail(m, { uid, from = BOSS, subject, text }) {
  await m.engine.syncInbox({ accountId: 'test' })
  m.inbox.messages.push(incoming({
    uid, from: [{ address: from, name: '' }],
    to: [{ address: 'owner@example.test', name: '' }], cc: [],
    subject, text,
  }))
  return m.engine.syncInbox({ accountId: 'test' })
}

test('a follow-up in the same thread sees the earlier letter and the reply already sent', async () => {
  const composer = fakeComposer({ body: '周五两位靠窗，我记下了。' })
  const m = makeEngine({ composer })
  await m.engine.updateSettings({ replyMode: 'review', trustedSenders: [BOSS] })
  await coverWithRule(m.engine, [BOSS])

  await mail(m, { uid: 71, subject: '订位', text: '周五晚上两位，靠窗。' })
  await mail(m, { uid: 72, subject: 'Re: 订位', text: '改成三个人。' })

  const followUp = composer.calls[composer.calls.length - 1]
  assert.match(followUp.history, /周五晚上两位/, 'the earlier letter in this thread is visible')
  assert.match(followUp.history, /助手回：周五两位靠窗/, 'what was already promised is visible too')
  assert.equal(composer.calls[0].history, '', 'the first letter of a thread starts empty')
})

test('a different subject with the same person is a different exchange', async () => {
  const composer = fakeComposer({ body: '好的。' })
  const m = makeEngine({ composer })
  await m.engine.updateSettings({ replyMode: 'review', trustedSenders: [BOSS] })
  await coverWithRule(m.engine, [BOSS])

  await mail(m, { uid: 73, subject: '订位', text: '周五两位。' })
  await mail(m, { uid: 74, subject: '发票抬头', text: '抬头改成公司。' })

  const last = composer.calls[composer.calls.length - 1]
  assert.equal(last.history, '', 'a new subject does not inherit the old exchange')
})

test('a different person in the same subject is a different exchange', async () => {
  const composer = fakeComposer({ body: '好的。' })
  const m = makeEngine({ composer })
  await m.engine.updateSettings({ replyMode: 'review', trustedSenders: [BOSS, 'other@example.test'] })
  await coverWithRule(m.engine, [BOSS, 'other@example.test'])

  await mail(m, { uid: 75, subject: '订位', text: '我是老板。' })
  await mail(m, { uid: 76, from: 'other@example.test', subject: 'Re: 订位', text: '我是另一个人。' })

  const last = composer.calls[composer.calls.length - 1]
  assert.equal(last.history, '', 'the thread is per person, not per subject alone')
})

test('forward prefixes and full-width colons still count as the same thread', async () => {
  const composer = fakeComposer({ body: '好的。' })
  const m = makeEngine({ composer })
  await m.engine.updateSettings({ replyMode: 'review', trustedSenders: [BOSS] })
  await coverWithRule(m.engine, [BOSS])

  await mail(m, { uid: 77, subject: '报价单', text: '请看报价。' })
  await mail(m, { uid: 78, subject: '答复：报价单', text: '价格再谈一下。' })
  await mail(m, { uid: 79, subject: 'Fwd: 报价单', text: '转发给你。' })

  const last = composer.calls[composer.calls.length - 1]
  assert.match(last.history, /请看报价/)
  assert.match(last.history, /价格再谈一下/)
})

test('turning it off sends only the current letter', async () => {
  const composer = fakeComposer({ body: '好的。' })
  const m = makeEngine({ composer })
  await m.engine.updateSettings({ replyMode: 'review', trustedSenders: [BOSS] })
  await coverWithRule(m.engine, [BOSS])
  await m.engine.updateAssistantSettings('test', { memory: false })

  await mail(m, { uid: 80, subject: '订位', text: '第一封。' })
  await mail(m, { uid: 81, subject: 'Re: 订位', text: '第二封。' })

  const last = composer.calls[composer.calls.length - 1]
  assert.equal(last.history, '')
})

test('the switch is exposed so the panel can show and toggle it', async () => {
  const m = makeEngine()
  assert.equal(m.engine.listAssistants()[0].memory, true)
  await m.engine.updateAssistantSettings('test', { memory: false })
  assert.equal(m.engine.listAssistants()[0].memory, false)
})

test('the quoted excerpt stands in when our own record is missing', async () => {
  const composer = fakeComposer({ body: '好的。' })
  const m = makeEngine({ composer })
  await m.engine.updateSettings({ replyMode: 'review', trustedSenders: [BOSS] })
  await coverWithRule(m.engine, [BOSS])

  // A thread whose earlier mail this mailbox never saw, only quoted here.
  await mail(m, {
    uid: 82, subject: 'Re: 团建', text: '在 2026-12-18 写道：\n> 团建定在周六下午，地点待定。\n那地点定了吗？',
  })

  const call = composer.calls[0]
  assert.match(call.history, /团建定在周六下午/, 'the quoted earlier mail is available as context')
  const task = m.engine.listTasks({})[0]
  const detail = await m.engine.readTask({ taskId: task.id })
  assert.match(detail.text, /那地点定了吗/, 'the sender own words stay the letter')
  assert.doesNotMatch(detail.text, /团建定在周六下午/, 'the quote is context, not the letter itself')
})
