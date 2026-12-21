import test from 'node:test'
import assert from 'node:assert/strict'
import { parseRaw } from '../src/mail.js'
import {
  makeEngine, campaignWithRecipients, approveNext, incoming, account,
} from './helpers.js'

/**
 * Regressions for the gaps found while comparing against GPT Dotmail. Each test
 * names the failure a user could actually hit: an empty body answer, a campaign
 * that never learns a letter bounced, a reply that cannot carry the signed
 * document, an owner who blocks their own address, and an outreach copy that
 * silently never reaches the owner.
 */

const raw = lines => lines.join('\r\n')

// 1. A newsletter written only in HTML used to arrive with an empty body, so
//    the answer said nothing. The real parser now converts the markup.
test('an HTML-only letter keeps its text instead of arriving blank', async () => {
  const view = await parseRaw(raw([
    'From: "Moss Bistro" <book@moss.example.test>',
    'To: owner@example.test',
    'Subject: Your table',
    'Message-ID: <html-1@moss.example.test>',
    'MIME-Version: 1.0',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<html><body><h1>预订确认</h1><p>周五 19:00，两位。</p>',
    '<p><a href="https://moss.example.test/x">查看详情</a></p></body></html>',
  ]))
  assert.match(view.text, /预订确认/)
  assert.match(view.text, /周五 19:00/)
  assert.match(view.text, /查看详情/, 'the link text survives instead of leaving an empty body')
  assert.equal(view.bodyNote, '', 'a readable body is not flagged as empty')
})

// 2. Every accepted campaign message is one the server took; the bounce report
//    is the only later evidence that the address was wrong.
test('a permanent bounce closes the message instead of leaving it sendable', async () => {
  const m = makeEngine()
  // The first poll only establishes the cursor; real mail is read after it.
  await m.engine.syncInbox({ accountId: 'test' })
  const c = await campaignWithRecipients(m.engine, [
    { email: 'gone@example.test', name: 'Gone', variables: { venue: 'Moss' } },
  ], { minSpacingMs: 0 })
  await approveNext(m.engine, c.id)
  const sent = await m.engine.run({ campaignId: c.id })
  assert.equal(sent.sent.length, 1)
  const originalId = sent.sent[0].messageId

  const view = await parseRaw(raw([
    'From: Mail Delivery Subsystem <MAILER-DAEMON@mx.example.test>',
    'To: owner@example.test',
    'Subject: Undelivered Mail Returned to Sender',
    'Message-ID: <dsn-1@mx.example.test>',
    'MIME-Version: 1.0',
    'Content-Type: multipart/report; report-type=delivery-status; boundary="B1"',
    '',
    '--B1',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'Delivery failed permanently.',
    '--B1',
    'Content-Type: message/delivery-status',
    '',
    'Reporting-MTA: dns; mx.example.test',
    '',
    'Final-Recipient: rfc822; gone@example.test',
    'Action: failed',
    'Status: 5.1.1',
    'Diagnostic-Code: smtp; 550 5.1.1 user unknown',
    '--B1',
    `Content-Type: message/rfc822`,
    '',
    'From: owner@example.test',
    'To: gone@example.test',
    `Message-ID: ${originalId}`,
    'Subject: Table',
    '',
    'Hi Gone, a table at Moss?',
    '--B1--',
  ]))
  assert.equal(view.deliveryStatus?.permanent, true, 'a 5.x.x report is permanent')
  assert.equal(view.deliveryStatus?.recipient, 'gone@example.test')
  assert.equal(view.deliveryStatus?.originalMessageId, originalId, 'the report points back at our message')

  m.inbox.messages.push(incoming({
    uid: 900, messageId: '<dsn-1@mx.example.test>',
    from: [{ address: 'mailer-daemon@mx.example.test', name: 'Mail Delivery Subsystem' }],
    subject: 'Undelivered Mail Returned to Sender',
    text: 'Delivery failed.\nFinal-Recipient: rfc822; gone@example.test\nStatus: 5.1.1',
    deliveryStatus: view.deliveryStatus,
  }))
  const synced = await m.engine.syncInbox({ accountId: 'test' })
  assert.equal(synced.bounces?.length, 1, 'the bounce is reported, not swallowed as machine mail')

  const campaign = m.store.state.campaigns[c.id]
  const initial = campaign.messages.find(x => x.kind === 'initial')
  assert.equal(initial.status, 'bounced')
  assert.match(initial.lastError ?? '', /5\.1\.1/)
  // There is no follow-up to cancel any more, so the bounce simply closes the
  // one letter that was actually sent.
  assert.equal(campaign.messages.length, 1, 'a bounce leaves no queued reminder behind')
  assert.equal((await m.engine.buildApprovalTicket({ campaignId: c.id })).empty, true, 'nothing is offered again')
  assert.equal(m.engine.listSuppressed().length, 0, 'a bounce never auto-blocks a real person')
})

// A 4.x.x deferral means the server is still trying; failing the message would
// cancel a campaign the recipient may yet receive.
test('a temporary 4.x.x deferral leaves the message deliverable', async () => {
  const m = makeEngine()
  await m.engine.syncInbox({ accountId: 'test' })
  const c = await campaignWithRecipients(m.engine, [
    { email: 'full@example.test', name: 'Full', variables: { venue: 'Moss' } },
  ], { minSpacingMs: 0 })
  await approveNext(m.engine, c.id)
  const sent = await m.engine.run({ campaignId: c.id })

  const view = await parseRaw(raw([
    'From: Mail Delivery Subsystem <MAILER-DAEMON@mx.example.test>',
    'To: owner@example.test',
    'Subject: Delivery delayed',
    'Message-ID: <dsn-2@mx.example.test>',
    'MIME-Version: 1.0',
    'Content-Type: multipart/report; report-type=delivery-status; boundary="B2"',
    '',
    '--B2',
    'Content-Type: message/delivery-status',
    '',
    'Reporting-MTA: dns; mx.example.test',
    '',
    'Final-Recipient: rfc822; full@example.test',
    'Action: delayed',
    'Status: 4.2.2',
    'Diagnostic-Code: smtp; 452 mailbox full',
    '--B2--',
  ]))
  assert.equal(view.deliveryStatus?.permanent, false, '4.x.x is temporary')

  m.inbox.messages.push(incoming({
    uid: 901, messageId: '<dsn-2@mx.example.test>',
    from: [{ address: 'mailer-daemon@mx.example.test', name: 'Mail Delivery Subsystem' }],
    subject: 'Delivery delayed', text: 'delayed', deliveryStatus: view.deliveryStatus,
  }))
  await m.engine.syncInbox({ accountId: 'test' })
  const target = m.store.state.campaigns[c.id].messages.find(x => x.kind === 'initial')
  assert.notEqual(target.status, 'bounced', 'a deferral is recorded but not treated as failure')
  assert.equal(sent.sent[0].messageId, target.messageId)
})

// 3. The reply is where the signed document has to go: outreach accepted
//    attachments, the answer path did not.
test('a reply from the panel carries the attachment the human attached', async () => {
  const { AttachmentStore } = await import('../src/attachments.js')
  const { tempDir } = await import('./helpers.js')
  const m = makeEngine({ attachments: new AttachmentStore(tempDir('dotmail-att')) })
  await m.engine.updateSettings({ replyMode: 'review' })
  await m.engine.saveRule({ from: 'alice@example.test', instruction: '应下来' })
  await m.engine.syncInbox({ accountId: 'test' })
  m.inbox.messages.push(incoming({
    uid: 21, messageId: '<ask-1@example.test>', from: [{ address: 'alice@example.test', name: 'Alice' }],
    subject: 'Please sign', text: 'Could you send the signed contract back?',
  }))
  await m.engine.syncInbox({ accountId: 'test' })
  const task = m.engine.listTasks({})[0]
  assert.ok(task, 'the letter became a task')

  const staged = await m.engine.stageAttachment({
    filename: 'contract.txt', contentBase64: Buffer.from('signed by owner').toString('base64'),
  })
  assert.ok(staged.id)

  // The panel's send button is the human approval; the attachment travels with
  // the approved body instead of being silently dropped from the answer.
  const prepared = await m.engine.replyToTask({
    taskId: task.id, body: 'Attached as requested.', attachmentIds: [staged.id],
  })
  assert.equal(prepared.status ?? 'replied', 'replied')
  assert.equal(m.smtp.sent.length, 1)
  const wire = m.smtp.sent[0]
  assert.match(wire.body, /Attached as requested\./)
  assert.equal(wire.attachments?.[0]?.filename, 'contract.txt')
  assert.ok(wire.attachments[0].path, 'the file is read from the verified attachment path')

  // An id that expired must fail the call, not send the letter without the file.
  await m.engine.syncInbox({ accountId: 'test' })
  m.inbox.messages.push(incoming({
    uid: 31, messageId: '<ask-2@example.test>', from: [{ address: 'bob@example.test', name: 'Bob' }],
    subject: 'And this one', text: 'Same please.',
  }))
  await m.engine.syncInbox({ accountId: 'test' })
  const second = m.engine.listTasks({}).find(t => t.from === 'bob@example.test')
  await assert.rejects(
    () => m.engine.replyToTask({ taskId: second.id, body: 'Here it is.', attachmentIds: ['att_missing'] }),
    error => error.code === 'INVALID_ATTACHMENT',
  )
  assert.equal(m.smtp.sent.length, 1, 'nothing was sent without the attachment it referred to')
})

// 4. Blocking the owner's own address used to be accepted, after which every
//    answer was suppressed and nothing explained why.
test('blocking the owner address is refused instead of silencing every reply', async () => {
  const m = makeEngine()
  await assert.rejects(
    () => m.engine.suppress({ accountId: 'test', email: 'owner@example.test', reason: 'test' }),
    error => error.code === 'OWNER_SUPPRESSED',
  )
  assert.equal(m.engine.listSuppressed().length, 0, 'nothing was half-added')

  const mixed = await m.engine.suppressMany({
    accountId: 'test', emails: ['alice@example.test', 'Owner@Example.test'],
  })
  assert.equal(mixed.added.length, 1)
  assert.deepEqual(mixed.refused, ['owner@example.test'])
  assert.equal(m.engine.listSuppressed().length, 1)
})

// 5. "Copy me on what the assistant sends" covered replies but not outreach,
//    and the opt-in must stay off by default.
test('campaign owner copy is opt-in per campaign and reaches the envelope', async () => {
  const m = makeEngine()
  const plain = await campaignWithRecipients(m.engine, [
    { email: 'alice@example.test', name: 'Alice', variables: { venue: 'Moss' } },
  ], { minSpacingMs: 0 })
  await approveNext(m.engine, plain.id)
  await m.engine.run({ campaignId: plain.id })
  assert.equal(m.smtp.sent[0].cc, undefined, 'an invitation batch does not flood the owner')

  const copied = await campaignWithRecipients(m.engine, [
    { email: 'bob@example.test', name: 'Bob', variables: { venue: 'Cedar' } },
  ], { minSpacingMs: 0, ccOwner: true })
  await approveNext(m.engine, copied.id)
  await m.engine.run({ campaignId: copied.id })
  assert.deepEqual(m.smtp.sent[1].cc, ['owner@example.test'], 'the copy is a real Cc on the wire')

  // Only an explicit boolean is accepted: a typo must not silently mean "off".
  await assert.rejects(
    () => m.engine.createCampaign({
      accountId: 'test', name: 'Bad', subject: 'S', body: 'B', policy: { ccOwner: 'yes' },
    }),
    error => error.code === 'INVALID_POLICY',
  )
})

test('the owner address is never added as a campaign recipient', async () => {
  const m = makeEngine()
  const c = await m.engine.createCampaign({ accountId: 'test', name: 'Self', subject: 'Hi {{name}}', body: 'Hello {{name}}' })
  const added = await m.engine.addRecipients({
    campaignId: c.id,
    recipients: [{ email: 'owner@example.test', name: 'Owner', variables: { venue: 'Moss' } }],
  })
  assert.deepEqual(added.added, [])
  assert.deepEqual(added.skipped, [{ email: 'owner@example.test', reason: 'own_account' }])
  assert.equal(added.pendingDrafts, 0, 'there is no draft that could cc the owner to itself')
})

// Bulk mail without a way out is what gets a domain reported. The header must
// describe a mailbox someone actually reads, so it exists only when configured.
test('an unsubscribe header appears only when a mailbox collects opt-outs', async () => {
  const withoutBox = makeEngine()
  const c1 = await campaignWithRecipients(withoutBox.engine, [
    { email: 'alice@example.test', name: 'Alice', variables: { venue: 'Moss' } },
  ], { minSpacingMs: 0 })
  await approveNext(withoutBox.engine, c1.id)
  await withoutBox.engine.run({ campaignId: c1.id })
  assert.equal(withoutBox.smtp.sent[0].listUnsubscribe, undefined,
    'no header is promised for a mailbox that does not exist')
  assert.equal(withoutBox.smtp.sent[0].listUnsubscribePost, undefined)

  const withBox = makeEngine({
    defaultAccount: { ...account(), unsubscribeMailbox: 'leave@example.test' },
  })
  const c2 = await campaignWithRecipients(withBox.engine, [
    { email: 'bob@example.test', name: 'Bob', variables: { venue: 'Cedar' } },
  ], { minSpacingMs: 0 })
  await approveNext(withBox.engine, c2.id)
  await withBox.engine.run({ campaignId: c2.id })
  assert.equal(withBox.smtp.sent[0].listUnsubscribe, '<mailto:leave@example.test?subject=unsubscribe>')
})
