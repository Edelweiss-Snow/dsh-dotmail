import test from 'node:test'
import assert from 'node:assert/strict'
import { createDotmailHttpHandler, trustedRequest } from '../src/http.js'

function fakeRes() {
  const res = {
    statusCode: 0, headers: {}, body: '', writableEnded: false, headersSent: false,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v },
    end(body) { this.body = body ?? ''; this.writableEnded = true; this.headersSent = true },
  }
  return res
}

function fakeReq({ method = 'GET', url = '/api/dotmail/state', headers = {}, body } = {}) {
  const baseHeaders = { host: '127.0.0.1:57901', ...headers }
  const req = {
    method, url, headers: baseHeaders,
    async *[Symbol.asyncIterator]() {
      if (body !== undefined) yield Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))
    },
  }
  return req
}

function fakeEngine(overrides = {}) {
  const calls = []
  const engine = {
    calls,
    accountsInfo: async () => [{ id: 'work', email: 'me@example.test', name: 'Me', smtp: true, imap: true, ready: true }],
    accountDefinition: () => undefined,
    listCampaigns: async () => [{ id: 'cmp_1', name: 'C', status: 'needs_approval', pendingDrafts: 2, counts: { approved: 1, sent: 3 } }],
    listReplyJobs: async () => [{ id: 'rpl_1', status: 'new', recipientEmail: 'a@example.test', subject: 'Re', receivedAt: Date.now() }],
    getCampaign: async () => ({ id: 'cmp_1', messages: [] }),
    buildApprovalTicket: async () => ({ campaignId: 'cmp_1', empty: false, digest: 'digest-1', count: 1, mode: 'batch', remainingDrafts: 0, preview: [{ to: 'a@example.test', subject: 's', body: 'b', kind: 'initial' }] }),
    recordApproval: async (input) => { calls.push(['recordApproval', input]); return { approved: input.approved ? 1 : 0 } },
    run: async () => { calls.push(['run']); return { sent: [], failed: [], retryScheduled: [], cancelled: [] } },
    cancelCampaign: async () => { calls.push(['cancel']); return { status: 'cancelled' } },
    createCampaign: async (input) => { calls.push(['createCampaign', input]); return { id: 'cmp_new' } },
    addRecipients: async (input) => { calls.push(['addRecipients', input]); return { added: input.recipients, skipped: [] } },
    syncInbox: async () => ({ accounts: [] }),
    readReply: async ({ replyId }) => ({ id: replyId, text: 'hello' }),
    listMessages: input => { calls.push(['listMessages', input]); return { messages: [], total: 0, hasMore: false, nextBefore: null } },
    readMessage: input => { calls.push(['readMessage', input]); return { id: input.id, body: '' } },
    proposeReply: async (input) => { calls.push(['proposeReply', input]); return { status: 'draft' } },
    suppress: async () => ({ suppressed: true }),
    verifyAccount: async () => ({ ok: true, checked: {} }),
    saveUiAccount: async (normalized, password, saved) => { calls.push(['saveUiAccount', { normalized, password, saved }]); return { saved: true } },
    deleteUiAccount: async () => ({ removed: true }),
    ...overrides,
  }
  return engine
}

async function call(handler, opts) {
  const res = fakeRes()
  await handler(fakeReq(opts), res)
  return { status: res.statusCode, headers: res.headers, json: JSON.parse(res.body || '{}') }
}

test('GET state returns account/campaign/reply summaries and never a password or credential reference', async () => {
  const engine = fakeEngine()
  const handler = createDotmailHttpHandler({ engine, configuredAccountIds: ['work'] })
  const out = await call(handler, { headers: { 'sec-fetch-site': 'same-origin' } })
  assert.equal(out.status, 200)
  assert.equal(out.json.ok, true)
  assert.equal(out.json.data.accounts[0].email, 'me@example.test')
  assert.equal(out.json.data.counts.pendingDrafts, 2)
  assert.equal(out.json.data.counts.awaitingSend, 1)
  assert.equal(out.json.data.counts.newReplies, 1)
  assert.match(out.headers['cache-control'], /no-store/)
  assert.doesNotMatch(out.body ?? '', /passwordRef|password|DSH_DOTMAIL_/)
})

test('cross-site or non-JSON requests are rejected before any engine mutation', async () => {
  const engine = fakeEngine()
  const handler = createDotmailHttpHandler({ engine })
  const cross = await call(handler, { method: 'POST', url: '/api/dotmail/campaigns/run', body: { campaignId: 'cmp_1' }, headers: { 'content-type': 'application/json', origin: 'https://evil.example' } })
  assert.equal(cross.status, 403)
  assert.equal(engine.calls.length, 0)
  const formPost = await call(handler, { method: 'POST', url: '/api/dotmail/campaigns/run', body: 'campaignId=cmp_1', headers: { 'content-type': 'application/x-www-form-urlencoded' } })
  assert.equal(formPost.status, 400)
  assert.equal(formPost.json.error.code, 'UNSUPPORTED_MEDIA_TYPE')
  assert.equal(engine.calls.length, 0)
  const okOrigin = await call(handler, { method: 'POST', url: '/api/dotmail/campaigns/run', body: { campaignId: 'cmp_1' }, headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:57901' } })
  assert.equal(okOrigin.status, 200)
  assert.deepEqual(engine.calls.at(-1), ['run'])
})

test('approval requires a real manifest digest, and send/create only accept whitelisted fields', async () => {
  const engine = fakeEngine()
  const handler = createDotmailHttpHandler({ engine })
  const stale = await call(handler, { method: 'POST', url: '/api/dotmail/campaigns/approve', body: { campaignId: 'cmp_1', digest: 'wrong', approved: true }, headers: { 'content-type': 'application/json' } })
  assert.equal(stale.status, 200)
  assert.equal(engine.calls[0][0], 'recordApproval')
  const create = await call(handler, {
    method: 'POST', url: '/api/dotmail/campaigns/create',
    body: {
      accountId: 'work', name: 'n', subject: 's', body: 'b',
      recipients: [{ email: 'a@example.test', name: 'A', variables: { v: '1' } }],
      policy: { approvalMode: 'per_message' },
      // fields the UI must not be able to inject:
      approvedFrom: 'ceo@evil.test', status: 'sent', passwordRef: 'x', messages: [{ status: 'approved' }],
    },
    headers: { 'content-type': 'application/json' },
  })
  assert.equal(create.status, 200)
  const createCall = engine.calls.find(c => c[0] === 'createCampaign')[1]
  assert.deepEqual(Object.keys(createCall).sort(), ['accountId', 'body', 'name', 'policy', 'subject'])
  const addCall = engine.calls.find(c => c[0] === 'addRecipients')[1]
  assert.deepEqual(addCall.recipients.map(r => r.email), ['a@example.test'])
  assert.equal(addCall.recipients[0].status, undefined)
})

test('failed recipient validation cancels the just-created campaign instead of leaving it live', async () => {
  const engine = fakeEngine({
    addRecipients: async () => { const e = new Error('No value supplied for template variable {{venue}}'); e.code = 'MISSING_VARIABLE'; throw e },
  })
  const handler = createDotmailHttpHandler({ engine })
  const out = await call(handler, {
    method: 'POST', url: '/api/dotmail/campaigns/create',
    body: { accountId: 'work', name: 'n', subject: 'Hi {{venue}}', body: 'b', recipients: [{ email: 'a@example.test' }] },
    headers: { 'content-type': 'application/json' },
  })
  assert.equal(out.status, 400)
  assert.equal(out.json.error.code, 'MISSING_VARIABLE')
  assert.ok(engine.calls.some(c => c[0] === 'cancel'), 'orphan campaign was cancelled')
})

test('panel account save stores a password only via the engine boundary and refuses configured ids', async () => {
  const engine = fakeEngine()
  const handler = createDotmailHttpHandler({ engine, configuredAccountIds: ['work'] })
  const conflict = await call(handler, {
    method: 'POST', url: '/api/dotmail/accounts/save',
    body: { id: 'work', email: 'me@example.test', password: 'secret', smtp: { host: 'smtp.example.test', port: 587, secure: false } },
    headers: { 'content-type': 'application/json' },
  })
  assert.equal(conflict.status, 409)
  assert.equal(conflict.json.error.code, 'ACCOUNT_ID_CONFLICT')
  const saved = await call(handler, {
    method: 'POST', url: '/api/dotmail/accounts/save',
    body: {
      id: 'home', email: 'me@example.test', name: 'Me', password: 'app-password',
      smtp: { host: 'smtp.example.test', port: 465, secure: true },
      imap: { host: 'imap.example.test', port: 993, secure: true },
    },
    headers: { 'content-type': 'application/json' },
  })
  assert.equal(saved.status, 200)
  const save = engine.calls.find(c => c[0] === 'saveUiAccount')[1]
  assert.equal(save.password, 'app-password')
  assert.equal(save.saved, true)
  assert.match(save.normalized.passwordRef, /^DSH_DOTMAIL_HOME_[0-9A-F]{8}$/)
  assert.equal(save.normalized.smtp.host, 'smtp.example.test')
  assert.doesNotMatch(JSON.stringify(saved.json), /app-password|passwordRef?/)
})

test('the panel can list pending opt-out requests and dismiss one, but never blocks without a decision', async () => {
  const dismissed = []
  const released = []
  const engine = fakeEngine({
    listUnsubscribeRequests: () => ([{ accountId: 'work', email: 'a@example.test', at: '2026-12-21T00:00:00.000Z', subject: 'Re: 周五', quiet: false, held: 2 }]),
    dismissUnsubscribe: async input => { dismissed.push(input); return { dismissed: true, held: 2 } },
    releaseHeld: async input => { released.push(input); return { released: 2 } },
  })
  const handler = createDotmailHttpHandler({ engine })
  const state = fakeRes()
  await handler(fakeReq({ url: '/api/dotmail/state' }), state)
  const parsed = JSON.parse(state.body)
  assert.deepEqual(parsed.data.unsubscribeRequests.map(r => r.email), ['a@example.test'])
  assert.equal(parsed.data.unsubscribeRequests[0].quiet, false)
  assert.equal(parsed.data.unsubscribeRequests[0].held, 2, 'the panel can say how many letters are paused')

  const ok = fakeRes()
  await handler(fakeReq({ method: 'POST', url: '/api/dotmail/unsubscribe/dismiss', headers: { 'content-type': 'application/json' }, body: { accountId: 'work', email: 'a@example.test' } }), ok)
  assert.equal(JSON.parse(ok.body).ok, true, ok.body)
  assert.equal(JSON.parse(ok.body).data.dismissed, true)
  assert.deepEqual(dismissed, [{ accountId: 'work', email: 'a@example.test' }])

  const bad = fakeRes()
  await handler(fakeReq({ method: 'POST', url: '/api/dotmail/unsubscribe/dismiss', headers: { 'content-type': 'application/json' }, body: { email: 'a@example.test' } }), bad)
  assert.equal(bad.statusCode, 400, 'a missing account is refused, not guessed')

  // Releasing paused letters is its own click, and it names the address.
  const release = await call(handler, {
    method: 'POST', url: '/api/dotmail/unsubscribe/release', headers: { 'content-type': 'application/json' },
    body: { accountId: 'work', email: 'a@example.test' },
  })
  assert.equal(release.status, 200, release.json?.error?.message)
  assert.equal(release.json.data.released, 2)
  assert.deepEqual(released, [{ accountId: 'work', email: 'a@example.test' }])
  const releaseBad = await call(handler, {
    method: 'POST', url: '/api/dotmail/unsubscribe/release', headers: { 'content-type': 'application/json' },
    body: { accountId: 'work' },
  })
  assert.equal(releaseBad.status, 400, 'an address is required, never guessed')
})

test('same-origin check rejects purpose-built CSRF shapes', () => {
  assert.equal(trustedRequest({ headers: { host: '127.0.0.1:1', origin: 'http://127.0.0.1:1', 'sec-fetch-site': 'same-origin' } }), true)
  assert.equal(trustedRequest({ headers: { host: '127.0.0.1:1', origin: 'http://127.0.0.1:1/', 'sec-fetch-site': 'same-origin' } }), true)
  assert.equal(trustedRequest({ headers: { host: '127.0.0.1:1', origin: 'null' } }), false)
  assert.equal(trustedRequest({ headers: { host: '127.0.0.1:1', origin: 'http://localhost:1' } }), false)
  assert.equal(trustedRequest({ headers: { host: '127.0.0.1:1', 'sec-fetch-site': 'cross-site' } }), false)
  assert.equal(trustedRequest({ headers: {} }), false)
})

test('messages/list forwards search and paging, and rejects malformed filters', async () => {
  const engine = fakeEngine()
  const handler = createDotmailHttpHandler({ engine })

  const searched = await call(handler, {
    method: 'POST', url: '/api/dotmail/messages/list',
    body: { query: 'alice', direction: 'in', limit: 10 },
    headers: { 'content-type': 'application/json' },
  })
  assert.equal(searched.status, 200, searched.json?.error?.message)
  const forwarded = engine.calls.find(c => c[0] === 'listMessages')[1]
  assert.equal(forwarded.query, 'alice')
  assert.equal(forwarded.direction, 'in')
  assert.equal(forwarded.limit, 10)

  const paged = await call(handler, {
    method: 'POST', url: '/api/dotmail/messages/list',
    body: { before: 1766000000000, beforeId: 'task:t9' }, headers: { 'content-type': 'application/json' },
  })
  assert.equal(paged.status, 200)
  const cursorArg = engine.calls.filter(c => c[0] === 'listMessages').at(-1)[1]
  assert.equal(cursorArg.before, 1766000000000)
  assert.equal(cursorArg.beforeId, 'task:t9')

  // A bad filter is refused instead of silently returning the whole mailbox.
  for (const body of [{ direction: 'sideways' }, { before: -1 }, { query: 42 }, { beforeId: '' }]) {
    const bad = await call(handler, {
      method: 'POST', url: '/api/dotmail/messages/list', body,
      headers: { 'content-type': 'application/json' },
    })
    assert.equal(bad.status, 400, JSON.stringify(body))
  }
})

test('messages/detail forwards one id, rejects malformed input, and maps a missing record to 404', async () => {
  const engine = fakeEngine({
    readMessage: input => {
      engine.calls.push(['readMessage', input])
      if (input.id === 'missing') {
        const error = new Error('Unknown message: missing')
        error.code = 'MESSAGE_NOT_FOUND'
        throw error
      }
      return { id: input.id, direction: 'out', body: 'sent words', bodySource: 'campaign' }
    },
  })
  const handler = createDotmailHttpHandler({ engine })
  const found = await call(handler, {
    method: 'POST', url: '/api/dotmail/messages/detail', body: { id: 'mail_1' },
    headers: { 'content-type': 'application/json' },
  })
  assert.equal(found.status, 200, found.json?.error?.message)
  assert.equal(found.json.data.body, 'sent words')
  assert.deepEqual(engine.calls.filter(c => c[0] === 'readMessage'), [['readMessage', { id: 'mail_1' }]])

  const missing = await call(handler, {
    method: 'POST', url: '/api/dotmail/messages/detail', body: { id: 'missing' },
    headers: { 'content-type': 'application/json' },
  })
  assert.equal(missing.status, 404)
  const bad = await call(handler, {
    method: 'POST', url: '/api/dotmail/messages/detail', body: { id: '   ' },
    headers: { 'content-type': 'application/json' },
  })
  assert.equal(bad.status, 400)
})

test('GET state carries the first recent page plus its match count', async () => {
  const engine = fakeEngine()
  engine.listMessages = input => {
    engine.calls.push(['listMessages', input])
    return { messages: [{ id: 'task:t1', direction: 'in', peer: 'a@example.test', subject: 's', at: 1 }], total: 7, hasMore: true, nextBefore: 1 }
  }
  const handler = createDotmailHttpHandler({ engine })
  const state = await call(handler, { url: '/api/dotmail/state' })
  assert.equal(state.status, 200, state.json?.error?.message)
  assert.equal(state.json.data.messages.length, 1)
  assert.equal(state.json.data.messagesTotal, 7)
  assert.equal(state.json.data.messagesHasMore, true)
})

test('the sidebar dot reads a tiny unread route, and opening the inbox marks it seen', async () => {
  const seen = []
  const engine = fakeEngine({
    unreadTasks: () => ({ count: 3, byAccount: { work: 3 } }),
    markTasksSeen: async body => { seen.push(body); return { count: 0, byAccount: { work: 0 } } },
  })
  const handler = createDotmailHttpHandler({ engine })

  const unread = await call(handler, { url: '/api/dotmail/unread' })
  assert.equal(unread.status, 200, unread.json?.error?.message)
  assert.deepEqual(unread.json.data, { count: 3, byAccount: { work: 3 } }, 'the dot does not need the whole state')

  const marked = await call(handler, {
    method: 'POST', url: '/api/dotmail/unread/seen',
    body: {}, headers: { 'content-type': 'application/json' },
  })
  assert.equal(marked.status, 200, marked.json?.error?.message)
  assert.equal(marked.json.data.count, 0)
  assert.deepEqual(seen, [{}], 'looking at the inbox moves the watermark for every mailbox')

  const bad = await call(handler, {
    method: 'POST', url: '/api/dotmail/unread/seen',
    body: { accountId: 7 }, headers: { 'content-type': 'application/json' },
  })
  assert.equal(bad.status, 400, 'a non-string mailbox id is refused before it reaches the engine')
})

test('GET state carries the unread counts so the first paint needs no second request', async () => {
  const engine = fakeEngine({ unreadTasks: () => ({ count: 2, byAccount: { work: 2 } }) })
  const handler = createDotmailHttpHandler({ engine })
  const state = await call(handler, { url: '/api/dotmail/state' })
  assert.equal(state.status, 200, state.json?.error?.message)
  assert.deepEqual(state.json.data.unread, { count: 2, byAccount: { work: 2 } })
})
