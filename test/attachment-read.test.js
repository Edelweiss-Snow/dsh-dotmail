import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeEngine, incoming, fakeComposer, fakeInbox, coverWithRule } from './helpers.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const fixture = name => fs.readFileSync(path.join(here, 'fixtures', name))

/**
 * Attachment content is fetched on demand and never stored. The poll only sees
 * names and sizes, so a big file cannot slow it down; a reply may read up to a
 * few documents and the panel can open one at a time.
 */

const QUOTE = {
  filename: 'quote-spruce.docx',
  contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  data: fixture('quote-spruce.docx'),
}

async function taskWith(m, attachment, uid = 51) {
  await m.engine.syncInbox({ accountId: 'test' })
  m.inbox.messages.push(incoming({
    uid, from: [{ address: 'boss@example.test', name: 'Boss' }],
    to: [{ address: 'owner@example.test', name: '' }], cc: [],
    subject: '报价对比', text: '请对比这两份报价。',
    attachments: [{ filename: attachment.filename, size: attachment.data.length, contentType: attachment.contentType }],
  }))
  return m.engine.syncInbox({ accountId: 'test' })
}

test('the panel can read one attachment on demand, and nothing is kept', async () => {
  const inbox = fakeInbox([], { attachments: [QUOTE] })
  const m = makeEngine({ inbox })
  await taskWith(m, QUOTE)
  const task = m.engine.listTasks({})[0]

  const read = await m.engine.readTaskAttachment({ taskId: task.id, index: 0 })
  assert.equal(read.kind, 'docx')
  assert.match(read.text, /6250\.00 元/)
  assert.equal(inbox.attachmentCalls.length, 1, 'the attachment is fetched exactly when asked for')
  assert.equal(JSON.stringify(m.store.state).includes('6250.00'), false, 'extracted text is never written to state')

  const audit = await m.engine.auditLog({ limit: 10 })
  assert.ok(audit.some(a => a.type === 'attachment_read'))
})

test('an automatic reply sees the document, so it can actually compare quotes', async () => {
  const composer = fakeComposer({ body: '两份都看过了。' })
  const m = makeEngine({ inbox: fakeInbox([], { attachments: [QUOTE] }), composer })
  await m.engine.updateSettings({ replyMode: 'review', trustedSenders: ['boss@example.test'] })
  await coverWithRule(m.engine, ['boss@example.test'])
  await taskWith(m, QUOTE, 52)

  assert.equal(m.smtp.sent.length, 1)
  const call = composer.calls[0]
  assert.match(call.attachments, /quote-spruce\.docx/)
  assert.match(call.attachments, /6250\.00 元/, 'the reply is written with the real numbers in hand')
})

test('a message without attachments asks nothing of the mailbox', async () => {
  const composer = fakeComposer({ body: '收到。' })
  const m = makeEngine({ inbox: fakeInbox(), composer })
  await m.engine.updateSettings({ replyMode: 'review', trustedSenders: ['boss@example.test'] })
  await coverWithRule(m.engine, ['boss@example.test'])
  await taskWith(m, { ...QUOTE, filename: 'note.txt' }, 53)
  assert.equal(composer.calls[0].attachments, '')
})

test('a paused mailbox will not reach into the mailbox for files', async () => {
  const m = makeEngine({ inbox: fakeInbox([], { attachments: [QUOTE] }) })
  await taskWith(m, QUOTE)
  const task = m.engine.listTasks({})[0]
  await m.engine.setAccountPaused({ accountId: 'test', paused: true })
  await assert.rejects(
    () => m.engine.readTaskAttachment({ taskId: task.id, index: 0 }),
    (error) => error.code === 'ACCOUNT_PAUSED',
  )
})

test('an unknown attachment index is refused, not guessed', async () => {
  const m = makeEngine({ inbox: fakeInbox([], { attachments: [QUOTE] }) })
  await taskWith(m, QUOTE)
  const task = m.engine.listTasks({})[0]
  await assert.rejects(
    () => m.engine.readTaskAttachment({ taskId: task.id, index: 5 }),
    (error) => error.code === 'ATTACHMENT_MISSING',
  )
})
