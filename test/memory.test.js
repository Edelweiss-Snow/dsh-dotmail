import test from 'node:test'
import assert from 'node:assert/strict'
import { makeEngine, incoming, fakeComposer } from './helpers.js'

/**
 * Memory is what makes the second reply sound like the same assistant: the
 * model sees what was already said to this person. Past mail stays untrusted
 * background, and the switch can turn it off.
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

test('a second letter from the same person arrives with the first one in view', async () => {
  const composer = fakeComposer({ body: '好的。' })
  const m = makeEngine({ composer })
  await m.engine.updateSettings({ replyMode: 'auto', trustedSenders: [BOSS] })

  await mail(m, { uid: 61, subject: '订位', text: '周五晚上两位，靠窗。' })
  await mail(m, { uid: 62, subject: '改一下', text: '改成三个人。' })

  const second = composer.calls[composer.calls.length - 1]
  assert.match(second.history, /周五晚上两位/, 'the earlier letter is remembered')
  assert.match(second.history, /已回过/, 'and marked as answered')
  const first = composer.calls[0]
  assert.equal(first.history, '', 'the first letter has nothing to remember')
})

test('another sender is not mixed into the memory', async () => {
  const composer = fakeComposer({ body: '好的。' })
  const m = makeEngine({ composer })
  await m.engine.updateSettings({ replyMode: 'auto', trustedSenders: [BOSS, 'other@example.test'] })

  await mail(m, { uid: 63, subject: '订位', text: '这是老板写的。' })
  await mail(m, { uid: 64, from: 'other@example.test', subject: '另一件事', text: '我是另一个人。' })

  const last = composer.calls[composer.calls.length - 1]
  assert.equal(last.history, '', 'a different person starts from zero')
})

test('turning memory off sends nothing but the current letter', async () => {
  const composer = fakeComposer({ body: '好的。' })
  const m = makeEngine({ composer })
  await m.engine.updateSettings({ replyMode: 'auto', trustedSenders: [BOSS] })
  await m.engine.updateAssistantSettings('test', { memory: false })

  await mail(m, { uid: 65, subject: '一', text: '第一封。' })
  await mail(m, { uid: 66, subject: '二', text: '第二封。' })

  const last = composer.calls[composer.calls.length - 1]
  assert.equal(last.history, '')
})

test('memory is exposed so the panel can show and toggle it', async () => {
  const m = makeEngine()
  assert.equal(m.engine.listAssistants()[0].memory, true)
  await m.engine.updateAssistantSettings('test', { memory: false })
  assert.equal(m.engine.listAssistants()[0].memory, false)
})
