import test from 'node:test'
import assert from 'node:assert/strict'
import { createChatNotifier, notificationText, notifiedFrom } from '../src/notify.js'

/**
 * The chat nudge is a convenience, and its whole contract is "never become a
 * problem": it must not wake a subagent, must not imply the assistant should
 * answer, and must not take the inbox loop down when the host has no agents.
 */

const entries = [
  { from: 'alice@example.test', fromName: 'Alice', subject: 'Friday?' },
  { from: 'bob@example.test', fromName: '', subject: '' },
]

test('the notice names each letter and forbids sending on its own', () => {
  const text = notificationText(entries)
  assert.match(text, /2 new messages arrived/)
  assert.match(text, /Alice <alice@example\.test>: Friday\?/)
  assert.match(text, /bob@example\.test: \(no subject\)/, 'a missing subject is not a blank line')
  assert.match(text, /Do not send, approve or reply on your own/)

  // A single letter reads as one letter, not "1 new messages".
  assert.match(notificationText([entries[0]]), /^A new message arrived/)
})

test('a notification is queued as an ordinary follow-up turn', () => {
  const sent = []
  const notifier = createChatNotifier({ getAgent: () => ({ followup: message => sent.push(message) }) })
  notifier.notify(entries[0])

  assert.equal(sent.length, 1, 'one letter is one nudge')
  const message = sent[0]
  assert.equal(message.role, 'user')
  assert.equal(message.source.kind, 'user', 'the harness only accepts a known user source here')
  assert.match(message.content[0].text, /A new message arrived/)
  assert.ok(message.id, 'every delivered message carries a stable identity')
})

test('no agent, a throwing host and a buggy followup all leave the mailbox running', () => {
  for (const getAgent of [
    () => undefined,
    () => { throw new Error('service exploded') },
    () => ({ followup: () => { throw new Error('inbox closed') } }),
    () => ({}),
  ]) {
    const warnings = []
    const notifier = createChatNotifier({ getAgent, logger: { warn: line => warnings.push(line) } })
    assert.doesNotThrow(() => notifier.notify(entries[0]))
    assert.equal(notifier.pending, 0, 'the nudge is dropped, never retried in a loop')
  }
})

test('a sudden burst is coalesced instead of becoming hundreds of turns', () => {
  const sent = []
  const notifier = createChatNotifier({ getAgent: () => ({ followup: message => sent.push(message) }) })
  for (let i = 0; i < 200; i += 1) {
    notifier.notify({ from: `person${i}@example.test`, fromName: '', subject: `Letter ${i}` })
  }
  const text = sent.map(m => m.content[0].text).join('\n')
  assert.match(text, /person0@example\.test/, 'the first letter of a burst is still announced')
  assert.match(text, /person199@example\.test/, 'the newest letter is announced')
})

test('only letters that became inbox tasks are announced', () => {
  const result = {
    accounts: [{
      accountId: 'work',
      tasks: [{ id: 't1', from: 'alice@example.test', fromName: 'Alice', subject: 'Hi' }],
      autoReplied: [{ id: 'r1' }],
      bounces: [{ recipient: 'gone@example.test' }],
    }],
  }
  const notified = notifiedFrom(result.accounts[0])
  assert.deepEqual(notified, [{ from: 'alice@example.test', fromName: 'Alice', subject: 'Hi' }])
  assert.deepEqual(notifiedFrom(undefined), [])
  assert.deepEqual(notifiedFrom({}), [])
})
