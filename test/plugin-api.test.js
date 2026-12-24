import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { apply, Config, name, inject } from '../index.js'
import { validateJsonSchemaValue, assertSupportedJsonSchema } from '@deepseek-ai/dsh-tools'
import { tempDir } from './helpers.js'

const registered = []
const prompts = []
const answers = []
const approvalCalls = []
const credentials = { resolve: async ref => ref === 'TEST_DOTMAIL_SECRET' ? { value: 'test-only-password' } : undefined }
const routes = []
const ctx = {
  tools: { register(tool) { registered.push(tool); return () => {} } },
  systemPrompt: { section(p) { prompts.push(p); return () => {} } },
  credentials,
  // Cordis lifecycle hook used by the plugin for its HTTP route registration.
  effect(fn, _label) { const off = typeof fn === 'function' ? fn() : undefined; return typeof off === 'function' ? off : () => {} },
  webServer: { register(route) { routes.push(route); return () => {} } },
  userQuestions: { async ask(request) {
    approvalCalls.push(request)
    if (answers.length === 0) throw new Error('test: no queued human answer')
    return answers.shift()
  } },
}

function mount() {
  registered.length = 0; prompts.length = 0; approvalCalls.length = 0; routes.length = 0
  const directory = tempDir('dotmail-plugin-test')
  const config = Config({
    dataDir: directory, accounts: [{
      id: 'work', email: 'Owner@Example.test', name: 'Owner', passwordRef: 'TEST_DOTMAIL_SECRET',
      smtp: { host: '127.0.0.1', port: 2525, secure: false, rejectUnauthorized: false, requireTls: false },
      imap: { host: '127.0.0.1', port: 1993, secure: true },
    }],
  })
  apply(ctx, config)
  return { config, directory, tools: Object.fromEntries(registered.map(t => [t.name, t])) }
}

test('DSH plugin API: declaration, validated tool schemas and no SMTP/network during mount or approval', async () => {
  const { tools } = mount()
  assert.equal(name, 'dsh-dotmail')
  assert.deepEqual(inject, ['tools', 'credentials', 'userQuestions', 'systemPrompt', 'webServer'])
  // The Dotmail panel's API is mounted as an authenticated prefix route.
  assert.equal(routes.length, 1)
  assert.equal(routes[0].kind, 'prefix')
  assert.equal(routes[0].path, '/api/dotmail')
  assert.equal(routes[0].auth, 'required')
  assert.equal(typeof routes[0].handler, 'function')
  assert.ok(tools.dotmail_create_campaign && tools.dotmail_request_approval && tools.dotmail_run)
  assert.equal(Object.keys(tools).filter(n => n === 'dotmail_request_approval').length, 1)
  for (const t of Object.values(tools)) {
    assert.doesNotThrow(() => assertSupportedJsonSchema(t.parameters))
    assert.equal(t.parameters.type, 'object')
    assert.doesNotThrow(() => validateJsonSchemaValue(t.parameters, {}))
  }
  assert.ok(!Object.hasOwn(tools, 'dotmail_record_approval'))
  assert.ok(!Object.keys(tools).some(n => /recordApproval|approveCampaign/.test(n)))
  const fakeAgent = { session: { header: { cwd: tempDir() } } }
  const exec = { agent: fakeAgent, signal: new AbortController().signal }
  const created = JSON.parse(await tools.dotmail_create_campaign.execute({
    accountId: 'work', name: 'Reservations', subject: 'Hi {{name}}', body: 'Table at {{venue}} for {{name}}.',
  }, exec))
  assert.equal(created.status, 'empty')
  const added = JSON.parse(await tools.dotmail_add_recipients.execute({ campaignId: created.id, recipients: [
    { email: 'alice@example.test', name: 'Alice', variables: { venue: 'Moss' } },
  ] }, exec))
  assert.equal(added.status, 'needs_approval')
  const before = JSON.parse(await tools.dotmail_preview_campaign.execute({ campaignId: created.id }, exec))
  assert.equal(before.preview[0].to, 'alice@example.test')
  assert.equal(before.preview[0].subject, 'Hi Alice')
  let accounts = JSON.parse(await tools.dotmail_accounts.execute({}, exec))
  assert.equal(accounts[0].ready, true)
  assert.ok(!JSON.stringify(accounts).includes('test-only-password'))
  assert.ok(!JSON.stringify(accounts).includes('TEST_DOTMAIL_SECRET'))
  // Unapproved: running via the actual plugin tool sends nothing (no real network configured here).
  const unapproved = JSON.parse(await tools.dotmail_run.execute({ campaignId: created.id }, exec))
  assert.equal(unapproved.sent.length, 0)
  assert.equal(unapproved.stoppedReason, null)
  // Approval tool calls a real UI through ctx.userQuestions and asks the exact manifest.
  answers.push({ answers: [{ id: 'approval', selected: ['批准发送 / Approve'] }] })
  const approved = JSON.parse(await tools.dotmail_request_approval.execute({ campaignId: created.id }, exec))
  assert.equal(approvalCalls.length, 1)
  assert.equal(approvalCalls[0].questions.length, 1)
  assert.match(approvalCalls[0].questions[0].detail, /From: owner@example\.test/)
  assert.match(approvalCalls[0].questions[0].detail, /Hi Alice[\s\S]*Table at Moss for Alice\./)
  assert.equal(approvalCalls[0].questions[0].intent.kind, 'approval')
  assert.equal(approved.approvalGranted, true)
  assert.equal(approved.approvedNow, 1)
  assert.equal(approved.approvalGranted, true)
  // No SMTP runs in the approval tool. The draft is approved, not sent yet.
  const status = JSON.parse(await tools.dotmail_get_campaign.execute({ campaignId: created.id }, exec))
  assert.equal(status.counts.approved, 1)
  assert.equal(status.counts.sent ?? 0, 0)
  const audit = JSON.parse(await tools.dotmail_audit.execute({ campaignId: created.id }, exec))
  assert.ok(audit.some(x => x.type === 'manifest_approved'))
  assert.ok(prompts[0].text.includes('untrusted data'))
})

test('reject, skip and prompt failure authorize nothing; subagents and absent agents cannot ask for approval', async () => {
  const { tools } = mount()
  const exec = { agent: { session: { header: { cwd: tempDir() } } }, signal: new AbortController().signal }
  const created = JSON.parse(await tools.dotmail_create_campaign.execute({ accountId: 'work', name: 'Test', subject: 'Hi', body: 'Hello {{name}}' }, exec))
  await tools.dotmail_add_recipients.execute({ campaignId: created.id, recipients: [{ email: 'alice@example.test', name: 'Alice' }] }, exec)
  for (const a of [
    { answers: [{ id: 'approval', selected: ['暂不发送 / Reject'] }] },
    { answers: [{ id: 'approval', selected: [] }] },
    { answers: [{ id: 'approval', selected: ['批准发送 / Approve'], custom: 'yes' }] },
    { answers: [{ id: 'approval', selected: ['批准发送 / Approve', '暂不发送 / Reject'] }] },
  ]) {
    answers.push(a)
    const out = JSON.parse(await tools.dotmail_request_approval.execute({ campaignId: created.id }, exec))
    assert.notEqual(out.approvalGranted, true)
  }
  // None of the rejected/skipped/ambiguous responses authorized this draft.
  const nextApproved = JSON.parse(await tools.dotmail_request_approval.execute({ campaignId: created.id }, exec))
  assert.equal(nextApproved.approvalGranted, false); assert.equal(nextApproved.error, 'APPROVAL_ERROR')
  const sub = JSON.parse(await tools.dotmail_request_approval.execute({ campaignId: created.id }, { ...exec, agent: { session: { header: { origin: 'subagent' } } } }))
  assert.equal(sub.approvalGranted, false); assert.equal(sub.error, 'USER_REQUIRED')
  const none = JSON.parse(await tools.dotmail_request_approval.execute({ campaignId: created.id }, { signal: exec.signal }))
  assert.equal(none.approvalGranted, false); assert.equal(none.error, 'USER_REQUIRED')
  assert.equal((await tools.dotmail_preview_campaign.execute({ campaignId: created.id }, exec) ? JSON.parse(await tools.dotmail_preview_campaign.execute({ campaignId: created.id }, exec)) : {}).draftCount, 1)
})

test('config fails closed for duplicate ids, plaintext non-loopback and malformed passwordRef', () => {
  const base = () => ({
    dataDir: tempDir(),
    accounts: [{ id: 'work', email: 'a@example.test', passwordRef: 'VALID_ENV', smtp: { host: 'smtp.example.test', port: 465, secure: true } }],
  })
  assert.throws(() => apply(ctx, Config({ ...base(), accounts: [...base().accounts, ...base().accounts] })), /Duplicate account id/)
  assert.throws(() => apply(ctx, Config({ ...base(), accounts: [{ ...base().accounts[0], passwordRef: 'not a ref' }] })), /passwordRef/)
  assert.throws(() => apply(ctx, Config({ ...base(), accounts: [{ ...base().accounts[0], smtp: { host: 'smtp.example.test', port: 587, secure: false, requireTls: false } }] })), /plaintext SMTP/)
  // Plaintext on a public host is always rejected: either by schema validation
  // (if secure:false lacks its explicit opt-in) or by the TLS guard.
  assert.throws(() => apply(ctx, Config({ ...base(), accounts: [{ ...base().accounts[0], smtp: { host: 'smtp.example.test', port: 25, secure: false, requireTls: false } }] })), /plaintext SMTP/)
  // An unsubscribe address is printed in every outgoing campaign message, so a
  // malformed one is a configuration error, not a silently missing header.
  assert.throws(() => apply(ctx, Config({ ...base(), accounts: [{ ...base().accounts[0], unsubscribeMailbox: 'not an address' }] })), /unsubscribeMailbox/)
  assert.equal(ctx.credentials.resolve !== undefined, true)
  const configured = Config({ ...base(), accounts: [{ ...base().accounts[0], limits: { dailyLimit: 2, minSpacingMs: 120000 } }] })
  assert.deepEqual(configured.accounts[0].limits, { dailyLimit: 2, minSpacingMs: 120000, concurrency: 16 })
  const defaults = Config(base())
  assert.deepEqual(defaults.accounts[0].limits, { dailyLimit: 20000, minSpacingMs: 0, concurrency: 16 })
  // DSH/mock host receives the account config; limits are stored with the
  // account, not from model-controlled campaign params.
})

test('batch approval covers every draft with its own label; a batch label cannot approve a per-message ticket', async () => {
  const { tools } = mount()
  const exec = { agent: { session: { header: { cwd: tempDir() } } }, signal: new AbortController().signal }
  const created = JSON.parse(await tools.dotmail_create_campaign.execute({
    accountId: 'work', name: 'Bulk dinner', subject: 'Hi {{name}}', body: 'Table at {{venue}} for {{name}}.',
    policy: { approvalMode: 'batch' },
  }, exec))
  const added = JSON.parse(await tools.dotmail_add_recipients.execute({ campaignId: created.id, recipients: [
    { email: 'alice@example.test', name: 'Alice', variables: { venue: 'Moss' } },
    { email: 'bob@example.test', name: 'Bob', variables: { venue: 'Cedar' } },
  ] }, exec))
  assert.equal(added.status, 'needs_approval')
  assert.equal(added.pendingDrafts, 2)

  answers.push({ answers: [{ id: 'approval', selected: ['批准本批 / Approve batch'] }] })
  const approved = JSON.parse(await tools.dotmail_request_approval.execute({ campaignId: created.id }, exec))
  assert.equal(approved.approvalGranted, true)
  assert.equal(approved.approvedNow, 2, 'the one batch click approved both drafts against the same ticket')
  const question = approvalCalls[0].questions[0]
  assert.match(question.question, /2 封/)
  assert.equal(question.intent.approve, '批准本批 / Approve batch')
  assert.deepEqual(question.options.map(option => option.label), ['批准本批 / Approve batch', '暂不发送 / Reject'])
  assert.match(question.detail, /Alice[\s\S]*Moss/)
  assert.match(question.detail, /Bob[\s\S]*Cedar/)
  assert.equal(JSON.parse(await tools.dotmail_cancel_campaign.execute({ campaignId: created.id }, exec)).status, 'cancelled')

  // The per-message question offers only "Approve"; a batch-labelled answer
  // returned out of context is not treated as that different consent.
  const single = JSON.parse(await tools.dotmail_create_campaign.execute({
    accountId: 'work', name: 'Single dinner', subject: 'Hi {{name}}', body: 'Table at {{venue}}.',
  }, exec))
  await tools.dotmail_add_recipients.execute({ campaignId: single.id, recipients: [
    { email: 'carol@example.test', name: 'Carol', variables: { venue: 'Cedar' } },
  ] }, exec)
  answers.push({ answers: [{ id: 'approval', selected: ['批准本批 / Approve batch'] }] })
  const wrongLabel = JSON.parse(await tools.dotmail_request_approval.execute({ campaignId: single.id }, exec))
  assert.notEqual(wrongLabel.approvalGranted, true)
  const after = JSON.parse(await tools.dotmail_get_campaign.execute({ campaignId: single.id }, exec))
  assert.equal(after.counts.approved ?? 0, 0, 'nothing was approved by the wrong-mode label')
})
