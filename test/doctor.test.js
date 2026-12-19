import test from 'node:test'
import assert from 'node:assert/strict'
import { makeEngine, fakeComposer } from './helpers.js'

/**
 * Self-check is the answer to "why is nothing happening?". It is read-only,
 * and the one thing it can send is a message to the owner, only because a
 * human pressed the button.
 */

test('the self-check names what is missing instead of just saying "not ready"', async () => {
  const m = makeEngine()
  const report = await m.engine.doctor()
  const byId = Object.fromEntries(report.checks.map(c => [c.id, c]))

  assert.equal(byId.mailbox.ok, true)
  assert.equal(byId.imap.ok, true)
  assert.equal(byId.model.ok, false, 'no composer is configured in this engine')
  assert.equal(byId.owner.ok, false, 'no personal mailbox and no extra address yet')
  assert.match(byId.owner.hint, /个人邮箱/)

  await m.engine.updateSettings({ trustedSenders: ['me@example.test'] })
  const after = await m.engine.doctor()
  assert.equal(after.checks.find(c => c.id === 'owner').ok, true)
  assert.equal(after.counts.tasks, 0)
})

test('a paused mailbox shows up in the self-check', async () => {
  const m = makeEngine()
  await m.engine.setAccountPaused({ accountId: 'test', paused: true })
  const report = await m.engine.doctor()
  assert.equal(report.accounts[0].paused, true)
  assert.equal(report.checks.find(c => c.id === 'paused').ok, false)
})

test('the self-test sends one message to the owner and is audited', async () => {
  const m = makeEngine()
  await m.engine.updateSettings({ trustedSenders: ['me@example.test'] })
  const out = await m.engine.sendSelfTest({})

  assert.equal(out.sent, true)
  assert.equal(out.to, 'me@example.test', 'the owner personal address gets it, not a stranger')
  assert.equal(m.smtp.sent.length, 1)
  assert.match(m.smtp.sent[0].subject, /自检/)
  assert.match(m.smtp.sent[0].body, /发件邮箱：owner@example\.test/)

  const audit = await m.engine.auditLog({ limit: 20 })
  assert.ok(audit.some(a => a.type === 'selftest_sent'))
})

test('without a trusted address the self-test goes to the mailbox itself', async () => {
  const m = makeEngine()
  const out = await m.engine.sendSelfTest({})
  assert.equal(out.to, 'owner@example.test')
})

test('a paused mailbox refuses the self-test instead of pretending to send', async () => {
  const m = makeEngine()
  await m.engine.setAccountPaused({ accountId: 'test', paused: true })
  await assert.rejects(
    () => m.engine.sendSelfTest({}),
    (error) => error.code === 'ACCOUNT_PAUSED',
  )
  assert.equal(m.smtp.sent.length, 0)
})

test('the model status is reported, not guessed', async () => {
  const m = makeEngine({ composer: fakeComposer() })
  const report = await m.engine.doctor()
  assert.equal(report.model.ready, true)
  assert.equal(report.checks.find(c => c.id === 'model').ok, true)
})
