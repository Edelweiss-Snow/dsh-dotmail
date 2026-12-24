import test from 'node:test'
import assert from 'node:assert/strict'
import { apply, Config } from '../index.js'
import { tempDir } from './helpers.js'

/**
 * Every earlier wiring bug (missing `uiAccounts`, wrong credential reference)
 * survived because the HTTP tests ran against a stub engine. This file drives
 * the real plugin — real DotmailEngine, real JsonStore, real routes — so a
 * method the route calls but the engine does not implement fails loudly here.
 * No network: the configured mailbox points at loopback and is never contacted
 * by these routes.
 */

const routes = []

function fakeRes() {
  return {
    statusCode: 0, headers: {}, body: '', writableEnded: false, headersSent: false,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v },
    end(body) { this.body = body ?? ''; this.writableEnded = true; this.headersSent = true },
  }
}

function fakeReq({ method = 'GET', url = '/api/dotmail/state', headers = {}, body } = {}) {
  return {
    method, url, headers: { host: '127.0.0.1:57901', ...headers },
    async *[Symbol.asyncIterator]() {
      if (body !== undefined) yield Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))
    },
  }
}

async function call(handler, options) {
  const res = fakeRes()
  await handler(fakeReq(options), res)
  let json
  try { json = JSON.parse(res.body) } catch { json = undefined }
  return { status: res.statusCode, json }
}

const json = { 'content-type': 'application/json' }
const post = (handler, route, body) => call(handler, { method: 'POST', url: `/api/dotmail/${route}`, headers: json, body })

function mountPlugin() {
  routes.length = 0
  const ctx = {
    tools: { register() { return () => {} } },
    systemPrompt: { section() { return () => {} } },
    credentials: { async resolve(ref) { return ref === 'TEST_DOTMAIL_SECRET' ? { value: 'test-only-password' } : undefined } },
    effect(fn) { const off = typeof fn === 'function' ? fn() : undefined; return typeof off === 'function' ? off : () => {} },
    webServer: { register(route) { routes.push(route); return () => {} } },
    userQuestions: { async ask() { throw new Error('no approval should be needed from an HTTP route') } },
  }
  apply(ctx, Config({
    dataDir: tempDir('dotmail-real-routes'),
    accounts: [{
      id: 'work', email: 'owner@example.test', name: 'Owner', passwordRef: 'TEST_DOTMAIL_SECRET',
      smtp: { host: '127.0.0.1', port: 2525, secure: false, requireTls: false },
    }],
  }))
  assert.equal(routes.length, 1)
  return routes[0].handler
}

test('every panel route works against the real engine, not a stub', async () => {
  const handler = mountPlugin()

  const state0 = await call(handler, { method: 'GET', url: '/api/dotmail/state' })
  assert.equal(state0.status, 200, state0.json?.error?.message)
  assert.equal(state0.json.data.accounts.length, 1)
  assert.equal(state0.json.data.accounts[0].id, 'work')
  assert.deepEqual(state0.json.data.campaigns, [])
  assert.equal(state0.json.data.counts.pendingDrafts, 0)
  assert.ok(!JSON.stringify(state0.json).includes('test-only-password'), 'never leaks the password')

  const created = await post(handler, 'campaigns/create', {
    accountId: 'work', name: '自测', subject: '给 {{name}}',
    body: '你好 {{name}}，这是一封测试。', recipients: [{ email: 'alice@example.test', name: 'Alice' }],
  })
  assert.equal(created.status, 200, created.json?.error?.message)
  const campaignId = created.json.data.id
  assert.match(campaignId, /^cmp_/)

  const state1 = await call(handler, { method: 'GET', url: '/api/dotmail/state' })
  assert.equal(state1.json.data.counts.pendingDrafts, 1, 'the draft is visible to the panel')
  assert.equal(state1.json.data.campaigns[0].id, campaignId)

  const ticket = await post(handler, 'campaigns/ticket', { campaignId })
  assert.equal(ticket.status, 200, ticket.json?.error?.message)
  assert.equal(ticket.json.data.preview.length, 1)
  assert.equal(ticket.json.data.preview[0].to, 'alice@example.test')
  // No AI footer is stamped on a new campaign by default.
  assert.equal(ticket.json.data.preview[0].body, '你好 Alice，这是一封测试。')
  assert.doesNotMatch(ticket.json.data.preview[0].body, /AI 助手|自动处理并发送/)
  const { digest } = ticket.json.data
  assert.ok(digest)

  const detail = await post(handler, 'campaigns/detail', { campaignId })
  assert.equal(detail.status, 200, detail.json?.error?.message)
  assert.equal(detail.json.data.campaign.id, campaignId)
  assert.equal(detail.json.data.campaign.messages[0].body, '你好 Alice，这是一封测试。', 'campaign detail exposes the stored body for review')
  assert.equal(detail.json.data.ticket.digest, digest)

  // The settings route accepts the custom wording; new campaigns append it
  // verbatim after rendering variables.
  const note = '— 署名：{{owner}} 的邮件助手'
  const settingsSaved = await post(handler, 'settings/save', { accountId: 'work', disclosure: true, disclosureText: note })
  assert.equal(settingsSaved.status, 200, settingsSaved.json?.error?.message)
  assert.equal(settingsSaved.json.data.disclosure, true)
  assert.equal(settingsSaved.json.data.disclosureText, note)
  const second = await post(handler, 'campaigns/create', {
    accountId: 'work', name: '自测自定义说明', subject: '给 {{name}} 的第二封',
    body: '你好 {{name}}，这是第二封。', recipients: [{ email: 'carol@example.test', name: 'Carol' }],
  })
  assert.equal(second.status, 200, second.json?.error?.message)
  const secondTicket = await post(handler, 'campaigns/ticket', { campaignId: second.json.data.id })
  assert.equal(secondTicket.status, 200, secondTicket.json?.error?.message)
  assert.equal(secondTicket.json.data.preview[0].body, `你好 Carol，这是第二封。\n\n${note}`)

  const approved = await post(handler, 'campaigns/approve', { campaignId, digest, approved: true })
  assert.equal(approved.status, 200, approved.json?.error?.message)
  assert.equal(approved.json.data.approved, 1)

  // A stale digest must not be able to approve anything.
  const stale = await post(handler, 'campaigns/approve', { campaignId, digest: 'not-the-real-digest', approved: true })
  assert.equal(stale.status, 409, 'a stale digest is a typed conflict, not a 500')
  assert.equal(stale.json.error.code, 'APPROVAL_STALE')

  const cancelled = await post(handler, 'campaigns/cancel', { campaignId })
  assert.equal(cancelled.status, 200, cancelled.json?.error?.message)
  assert.equal(cancelled.json.data.status, 'cancelled')

  const suppressed = await post(handler, 'campaigns/suppress', { accountId: 'work', email: 'bob@example.test' })
  assert.equal(suppressed.status, 200, suppressed.json?.error?.message)
  assert.equal(suppressed.json.data.suppressed, true)
})

test('route error paths answer with a typed code instead of crashing', async () => {
  const handler = mountPlugin()

  const unknown = await post(handler, 'does/not/exist', {})
  assert.equal(unknown.status, 404)

  const missing = await post(handler, 'campaigns/ticket', {})
  assert.equal(missing.status, 400)
  assert.equal(missing.json.error.code, 'INVALID_INPUT')

  const ghost = await post(handler, 'campaigns/detail', { campaignId: 'cmp_missing' })
  assert.ok(ghost.status >= 400)
  assert.ok(typeof ghost.json.error.code === 'string' && ghost.json.error.code.length > 0)

  const ghostReply = await post(handler, 'replies/read', { replyId: 'rpl_missing' })
  assert.ok(ghostReply.status >= 400, 'unknown reply is an error, not an empty success')
  assert.ok(typeof ghostReply.json.error.code === 'string')

  // The configured mailbox cannot be deleted from the panel.
  const guarded = await post(handler, 'accounts/delete', { accountId: 'work' })
  assert.equal(guarded.status, 409)
  assert.equal(guarded.json.error.code, 'ACCOUNT_MANAGED_BY_CONFIG')
})

test('attachments travel from the upload route into the approval ticket', async () => {
  const handler = mountPlugin()

  const upload = await post(handler, 'attachments/upload', {
    filename: '菜单.pdf',
    contentBase64: Buffer.from('menu-bytes', 'utf8').toString('base64'),
  })
  assert.equal(upload.status, 200, upload.json?.error?.message)
  assert.match(upload.json.data.sha256, /^[a-f0-9]{64}$/)

  const created = await post(handler, 'campaigns/create', {
    accountId: 'work', name: '带附件', subject: '你好 {{name}}', body: '正文',
    recipients: [{ email: 'alice@example.test', name: 'Alice' }],
    attachmentIds: [upload.json.data.id],
  })
  assert.equal(created.status, 200, created.json?.error?.message)

  const ticket = await post(handler, 'campaigns/ticket', { campaignId: created.json.data.campaignId })
  assert.equal(ticket.status, 200, ticket.json?.error?.message)
  assert.equal(ticket.json.data.attachments.length, 1)
  assert.equal(ticket.json.data.attachments[0].filename, '菜单.pdf')
  assert.equal(ticket.json.data.attachments[0].sha256, upload.json.data.sha256)

  // A file whose name escapes the storage directory is refused, not normalized
  // into something surprising.
  const odd = await post(handler, 'attachments/upload', { filename: '   ', contentBase64: 'YWJj' })
  assert.equal(odd.status, 400)
  assert.equal(odd.json.error.code, 'INVALID_ATTACHMENT')

  // An unknown upload id cannot be smuggled into a campaign.
  const stale = await post(handler, 'campaigns/create', {
    accountId: 'work', name: 'x', subject: 's', body: 'b',
    recipients: [{ email: 'bob@example.test', name: 'Bob' }], attachmentIds: ['att_gone'],
  })
  assert.equal(stale.status, 400)
  assert.equal(stale.json.error.code, 'INVALID_ATTACHMENT')
})

test('the mailbox row buttons reach the real engine: pause, resume, role and delete', async () => {
  const handler = mountPlugin()

  const paused = await post(handler, 'accounts/pause', { accountId: 'work', paused: true })
  assert.equal(paused.status, 200, paused.json?.error?.message)
  assert.equal(paused.json.data.paused, true)

  const afterPause = await call(handler, { method: 'GET', url: '/api/dotmail/state' })
  assert.equal(afterPause.json.data.accounts[0].paused, true, 'the row can show the state it just set')

  const resumed = await post(handler, 'accounts/pause', { accountId: 'work', paused: false })
  assert.equal(resumed.status, 200, resumed.json?.error?.message)
  const afterResume = await call(handler, { method: 'GET', url: '/api/dotmail/state' })
  assert.equal(afterResume.json.data.accounts[0].paused, false)

  const role = await post(handler, 'accounts/role', { accountId: 'work', role: 'personal' })
  assert.equal(role.status, 200, role.json?.error?.message)
  assert.equal(role.json.data.role, 'personal')

  // An unknown mailbox is refused by name instead of silently doing nothing.
  const wrong = await post(handler, 'accounts/pause', { accountId: 'nobody', paused: true })
  assert.equal(wrong.status, 409)
  assert.equal(wrong.json.error.code, 'ACCOUNT_UNAVAILABLE')

  // A configured mailbox cannot be deleted from the panel.
  const blocked = await post(handler, 'accounts/delete', { accountId: 'work' })
  assert.equal(blocked.status, 409)
  assert.equal(blocked.json.error.code, 'ACCOUNT_MANAGED_BY_CONFIG')
})
