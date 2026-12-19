import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { AttachmentStore, MAX_FILES, decodeUpload, normalizeFilename } from '../src/attachments.js'
import { makeEngine, tempDir } from './helpers.js'

/**
 * Attachments must be bound to what a human approved. These tests cover the
 * storage layer, the claim step, the approval digest and — most importantly —
 * that changed or missing bytes stop the send instead of going out.
 */

function b64(text) {
  return Buffer.from(text, 'utf8').toString('base64')
}

function setup() {
  const dir = tempDir('dotmail-attach')
  const attachments = new AttachmentStore(path.join(dir, 'attachments'))
  const m = makeEngine({ dir, attachments })
  return { ...m, attachments, dir }
}

async function campaignWithFile(m, { content = 'menu-v1', filename = '菜单.pdf' } = {}) {
  const staged = await m.engine.stageAttachment({ filename, contentBase64: b64(content) })
  const campaign = await m.engine.createCampaign({
    accountId: 'test', name: '预约', subject: '你好 {{name}}', body: '正文 {{name}}',
    attachmentIds: [staged.id],
  })
  await m.engine.addRecipients({ campaignId: campaign.id, recipients: [{ email: 'alice@example.test', name: 'Alice' }] })
  return { staged, campaign }
}

test('file names are sanitized and bad payloads are rejected before anything is written', () => {
  assert.equal(normalizeFilename('/etc/passwd'), 'passwd', 'path components are stripped')
  assert.equal(normalizeFilename('..\\..\\evil.txt'), 'evil.txt')
  assert.throws(() => normalizeFilename('   '), /file name/i)
  assert.throws(() => normalizeFilename('.hidden'), /dot/i)
  assert.throws(() => normalizeFilename('x'.repeat(200)), /too long/i)
  assert.throws(() => decodeUpload({ filename: 'a.txt', contentBase64: '' }), /empty/i)
  assert.throws(() => decodeUpload({ filename: 'a.txt', contentBase64: '!!!not base64!!!' }), /base64/i)
})

test('an uploaded file is stored by hash, claimed by the campaign and shown in the approval ticket', async () => {
  const m = setup()
  const { staged, campaign } = await campaignWithFile(m)

  assert.match(staged.sha256, /^[a-f0-9]{64}$/)
  assert.equal(staged.size, Buffer.byteLength('menu-v1'))
  // Staging is not sending: nothing left the machine.
  assert.equal(m.smtp.sent.length, 0)

  const summary = await m.engine.getCampaign({ campaignId: campaign.id })
  assert.equal(summary.attachments.length, 1)
  assert.equal(summary.attachments[0].filename, '菜单.pdf')
  assert.deepEqual(m.engine.listStagedAttachments(), [], 'the claim emptied the staging area')

  const ticket = await m.engine.buildApprovalTicket({ campaignId: campaign.id })
  assert.equal(ticket.attachments.length, 1)
  assert.equal(ticket.attachments[0].sha256, staged.sha256)
  assert.equal(ticket.preview.length, 1, 'the manifest is still per-recipient')
})

test('the attachment hash is part of the approval digest', async () => {
  const m = setup()
  const recipient = [{ email: 'alice@example.test', name: 'Alice' }]
  const stagedA = await m.engine.stageAttachment({ filename: 'a.txt', contentBase64: b64('same-name-different-bytes') })
  const first = await m.engine.createCampaign({ accountId: 'test', name: 'A', subject: 's {{name}}', body: 'b', attachmentIds: [stagedA.id] })
  await m.engine.addRecipients({ campaignId: first.id, recipients: recipient })
  const ticketFirst = await m.engine.buildApprovalTicket({ campaignId: first.id })

  const stagedB = await m.engine.stageAttachment({ filename: 'a.txt', contentBase64: b64('other bytes here') })
  const second = await m.engine.createCampaign({ accountId: 'test', name: 'A', subject: 's {{name}}', body: 'b', attachmentIds: [stagedB.id] })
  await m.engine.addRecipients({ campaignId: second.id, recipients: recipient })
  const ticketSecond = await m.engine.buildApprovalTicket({ campaignId: second.id })

  assert.equal(ticketFirst.attachments[0].filename, ticketSecond.attachments[0].filename, 'same file name…')
  assert.notEqual(ticketFirst.attachments[0].sha256, ticketSecond.attachments[0].sha256, '…different content')
})

test('an approved message is sent with the file, and the engine re-hashes it first', async () => {
  const m = setup()
  const { campaign } = await campaignWithFile(m)
  const ticket = await m.engine.buildApprovalTicket({ campaignId: campaign.id })
  await m.engine.recordApproval({ campaignId: campaign.id, digest: ticket.digest, approved: true, approver: 'human' })
  const result = await m.engine.run({ campaignId: campaign.id })

  assert.equal(result.sent.length, 1, JSON.stringify(result))
  const sent = m.smtp.sent[0]
  assert.equal(sent.attachments.length, 1)
  assert.equal(sent.attachments[0].filename, '菜单.pdf')
  assert.equal(fs.readFileSync(sent.attachments[0].path, 'utf8'), 'menu-v1', 'the real bytes are attached')
})

test('bytes changed after approval block the send instead of going out', async () => {
  const m = setup()
  const { campaign, staged } = await campaignWithFile(m)
  const ticket = await m.engine.buildApprovalTicket({ campaignId: campaign.id })
  await m.engine.recordApproval({ campaignId: campaign.id, digest: ticket.digest, approved: true, approver: 'human' })

  // Same length, different content: only the hash can catch this.
  const blob = m.attachments.pathFor(staged.sha256)
  fs.writeFileSync(blob, 'menu-v2')

  const result = await m.engine.run({ campaignId: campaign.id })
  assert.equal(m.smtp.sent.length, 0, 'nothing was handed to SMTP')
  assert.equal(result.sent.length, 0)
  assert.equal(result.failed.length, 1)
  assert.match(result.failed[0].reason, /ATTACHMENT_CHANGED/)
  assert.equal(result.failed[0].attachmentBlocked, true)

  const summary = await m.engine.getCampaign({ campaignId: campaign.id })
  assert.equal(summary.counts.failed, 1)
})

test('a deleted blob blocks the send too, and cancelling the campaign cleans up', async () => {
  const m = setup()
  const { campaign, staged } = await campaignWithFile(m)
  const ticket = await m.engine.buildApprovalTicket({ campaignId: campaign.id })
  await m.engine.recordApproval({ campaignId: campaign.id, digest: ticket.digest, approved: true, approver: 'human' })

  fs.unlinkSync(m.attachments.pathFor(staged.sha256))
  const result = await m.engine.run({ campaignId: campaign.id })
  assert.equal(m.smtp.sent.length, 0)
  assert.match(result.failed[0].reason, /ATTACHMENT_MISSING/)

  await m.engine.cancelCampaign({ campaignId: campaign.id })
  assert.equal(fs.existsSync(m.attachments.pathFor(staged.sha256)), false, 'the blob is gone')
})

test('the per-send file limit and unknown references are refused', async () => {
  const m = setup()
  for (let i = 0; i < MAX_FILES; i += 1) {
    await m.engine.stageAttachment({ filename: `f${i}.txt`, contentBase64: b64(`file ${i}`) })
  }
  await assert.rejects(
    m.engine.stageAttachment({ filename: 'one-too-many.txt', contentBase64: b64('nope') }),
    (error) => error.code === 'ATTACHMENT_LIMIT',
  )
  await assert.rejects(
    m.engine.createCampaign({ accountId: 'test', name: 'n', subject: 's', body: 'b', attachmentIds: ['att_missing'] }),
    (error) => error.code === 'INVALID_ATTACHMENT',
  )

  // Dropping a staged upload removes it from the list.
  const staged = m.engine.listStagedAttachments()
  await m.engine.dropStagedAttachment({ uploadId: staged[0].id })
  assert.equal(m.engine.listStagedAttachments().length, MAX_FILES - 1)
})

test('without an attachment store the panel upload fails closed', async () => {
  const m = makeEngine()
  await assert.rejects(
    m.engine.stageAttachment({ filename: 'a.txt', contentBase64: b64('x') }),
    (error) => error.code === 'ATTACHMENTS_UNAVAILABLE',
  )
})
