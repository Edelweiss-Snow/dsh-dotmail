import test from 'node:test'
import assert from 'node:assert/strict'
import { apply, Config } from '../index.js'
import { tempDir } from './helpers.js'

/**
 * The panel writes a password to the host credential store and later deletes
 * the mailbox. Those two steps must address the SAME credential reference, or
 * removing a mailbox silently leaves its secret behind. This test drives the
 * real plugin (not a stub engine) through its HTTP route to prove that.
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

function mountPlugin() {
  routes.length = 0
  const secretWrites = []
  const secretRemovals = []
  const ctx = {
    tools: { register() { return () => {} } },
    systemPrompt: { section() { return () => {} } },
    credentials: {
      async resolve() { return undefined },
      async set(ref, value) { secretWrites.push([ref, value]) },
      async unset(ref) { secretRemovals.push(ref) },
    },
    effect(fn) { const off = typeof fn === 'function' ? fn() : undefined; return typeof off === 'function' ? off : () => {} },
    webServer: { register(route) { routes.push(route); return () => {} } },
    userQuestions: { async ask() { throw new Error('not used here') } },
  }
  apply(ctx, Config({ dataDir: tempDir('dotmail-ui-accounts'), accounts: [] }))
  assert.equal(routes.length, 1)
  return { handler: routes[0].handler, secretWrites, secretRemovals }
}

test('panel save and delete address the same credential reference, so deleting a mailbox removes its secret', async () => {
  const { handler, secretWrites, secretRemovals } = mountPlugin()

  const saved = await call(handler, {
    method: 'POST', url: '/api/dotmail/accounts/save', headers: json,
    body: {
      id: 'home', email: 'inkdatura@163.com', name: 'Ink', password: 'app-password',
      smtp: { host: 'smtp.163.com', port: 465, secure: true },
      imap: { host: 'imap.163.com', port: 993, secure: true },
    },
  })
  assert.equal(saved.status, 200, saved.json?.error?.message)
  assert.equal(secretWrites.length, 1, 'the password goes to the credential store exactly once')
  const [reference, secret] = secretWrites[0]
  assert.equal(secret, 'app-password')
  assert.match(reference, /DSH_DOTMAIL_HOME_[A-Z0-9]{8}$/, 'reference is the deterministic panel reference')

  // The password is never echoed back to the browser.
  assert.ok(!JSON.stringify(saved.json).includes('app-password'), 'no password in the HTTP response')

  const removed = await call(handler, {
    method: 'POST', url: '/api/dotmail/accounts/delete', headers: json,
    body: { accountId: 'home' },
  })
  assert.equal(removed.status, 200, removed.json?.error?.message)
  assert.deepEqual(secretRemovals, [reference], 'delete removes exactly the reference that save wrote')
})
