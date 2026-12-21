import test from 'node:test'
import assert from 'node:assert/strict'
import { makeEngine, incoming, fakeComposer, campaignWithRecipients, approveNext } from './helpers.js'

/**
 * Pausing is Dotmail's "turn the address off": nothing is received and nothing
 * is sent, but the address, its history and its pending mail stay exactly as
 * they were, ready to resume.
 */

test('a paused mailbox neither reads nor sends, and resuming continues where it stopped', async () => {
  const m = makeEngine({ composer: fakeComposer({ body: '收到。' }) })
  await m.engine.updateSettings({ replyMode: 'review' })
  await m.engine.saveRule({ from: 'alice@example.test', instruction: '应下来' })
  const c = await campaignWithRecipients(m.engine)
  await approveNext(m.engine, c.id)

  await m.engine.setAccountPaused({ accountId: 'test', paused: true })
  assert.equal((await m.engine.accountsInfo())[0].paused, true)

  const poll = await m.engine.syncInbox({ accountId: 'test' })
  assert.equal(poll.skipped, 'paused', 'a paused mailbox is not polled')

  const run = await m.engine.run({ campaignId: c.id })
  assert.equal(run.sent.length, 0, 'an approved message waits instead of leaving')
  assert.equal(run.stoppedReason, 'account_paused')
  assert.equal(m.smtp.sent.length, 0)

  await m.engine.setAccountPaused({ accountId: 'test', paused: false })
  const after = await m.engine.run({ campaignId: c.id })
  assert.equal(after.sent.length, 1, 'resuming sends what was already approved')
  const poll2 = await m.engine.syncInbox({ accountId: 'test' })
  assert.equal(poll2.baseline, true, 'the cursor survives the pause')

  const audit = await m.engine.auditLog({ limit: 40 })
  assert.ok(audit.some(a => a.type === 'account_paused'))
  assert.ok(audit.some(a => a.type === 'account_resumed'))
})

test('a paused mailbox refuses to answer mail instead of dropping the task', async () => {
  const m = makeEngine({ composer: fakeComposer({ body: '收到。' }) })
  await m.engine.setAccountPaused({ accountId: 'test', paused: true })
  await m.engine.syncInbox({ accountId: 'test' })
  m.inbox.messages.push(incoming({ uid: 41, text: '在吗' }))
  const out = await m.engine.syncInbox({ accountId: 'test' })
  assert.equal(out.skipped, 'paused')
  assert.equal(m.engine.listTasks({}).length, 0, 'nothing is pulled in while paused')
})

test('pausing is refused for an unknown mailbox', async () => {
  const m = makeEngine()
  await assert.rejects(
    () => m.engine.setAccountPaused({ accountId: 'nope', paused: true }),
    (error) => error.code === 'ACCOUNT_UNAVAILABLE',
  )
})
