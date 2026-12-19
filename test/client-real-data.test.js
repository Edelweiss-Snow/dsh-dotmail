import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { apply, Config } from '../index.js'
import { tempDir } from './helpers.js'

/**
 * Contract test between the two halves of the plugin: the payloads the real
 * server produces are fed, unchanged, into the real client components. A field
 * the client expects but the server does not send (or vice versa) crashes or
 * blanks the panel here instead of in front of the user.
 */

const here = path.dirname(fileURLToPath(import.meta.url))

function loadClient() {
  const registrations = []
  const previous = globalThis.window
  globalThis.window = {
    __ModuleLoader__: {
      load({ factory }) {
        registrations.push(factory(name => {
          if (name === 'react') return React
          throw new Error(`unexpected client require: ${name}`)
        }))
      },
    },
  }
  try {
    new Function(fs.readFileSync(path.join(here, '..', 'client.js'), 'utf8'))()
  } finally {
    globalThis.window = previous
  }
  return registrations[0]
}

const routes = []
function mountPlugin() {
  routes.length = 0
  const ctx = {
    tools: { register() { return () => {} } },
    systemPrompt: { section() { return () => {} } },
    credentials: { async resolve() { return { value: 'test-only-password' } } },
    effect(fn) { const off = typeof fn === 'function' ? fn() : undefined; return typeof off === 'function' ? off : () => {} },
    webServer: { register(route) { routes.push(route); return () => {} } },
    userQuestions: { async ask() { throw new Error('not used') } },
  }
  apply(ctx, Config({
    dataDir: tempDir('dotmail-client-contract'),
    accounts: [{
      id: 'work', email: 'owner@example.test', name: 'Owner', passwordRef: 'TEST_DOTMAIL_SECRET',
      smtp: { host: '127.0.0.1', port: 2525, secure: false, requireTls: false },
    }],
  }))
  return routes[0].handler
}

async function call(handler, { method = 'GET', route = 'state', body } = {}) {
  const res = {
    statusCode: 0, headers: {}, body: '', writableEnded: false, headersSent: false,
    setHeader(k, v) { this.headers[k] = v },
    end(b) { this.body = b ?? ''; this.writableEnded = true; this.headersSent = true },
  }
  const req = {
    method, url: `/api/dotmail/${route}`, headers: { host: '127.0.0.1:57901', 'content-type': 'application/json' },
    async *[Symbol.asyncIterator]() { if (body !== undefined) yield Buffer.from(JSON.stringify(body)) },
  }
  await handler(req, res)
  return JSON.parse(res.body).data
}

test('real server payloads render in the real panel without crashing', async () => {
  const handler = mountPlugin()
  const created = await call(handler, {
    method: 'POST', route: 'campaigns/create',
    body: {
      accountId: 'work', name: '自测', subject: '给 {{name}}',
      body: '你好 {{name}}，这是一封测试。', recipients: [{ email: 'alice@example.test', name: 'Alice' }],
    },
  })
  const campaignId = created.id
  const state = await call(handler)
  const ticket = await call(handler, { method: 'POST', route: 'campaigns/ticket', body: { campaignId } })
  const detail = await call(handler, { method: 'POST', route: 'campaigns/detail', body: { campaignId } })

  const { DotmailPage, CampaignPanel } = loadClient()
  const { JSDOM } = await import('jsdom')
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://127.0.0.1:57901/' })
  const hadNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const previous = { window: globalThis.window, document: globalThis.document }
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true, writable: true })
  dom.window.HTMLElement.prototype.scrollIntoView = () => {}
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const { createRoot } = await import('react-dom/client')
  const { act } = await import('react')

  const calls = []
  const api = {
    state: async () => state,
    detail: async () => detail,
    ticket: async () => ticket,
    approve: async (body) => { calls.push(['approve', body]); return { approved: 1 } },
    run: async (body) => { calls.push(['run', body]); return { sent: [], failed: [] } },
    cancel: async () => ({ status: 'cancelled' }),
  }
  const root = createRoot(document.getElementById('root'))
  await act(async () => {
    root.render(React.createElement(DotmailPage, { dotmail: { api, initialState: state } }))
  })
  const text = () => document.body.textContent
  assert.match(text(), /自测/, 'the campaign from the real server is listed')
  assert.match(text(), /待批准草稿/, 'the panel chrome rendered')

  // The compose tab is reachable from the same real state.
  const composeTab = [...document.querySelectorAll('button')].find(b => /写新邮件|tabCompose/.test(b.textContent))
  assert.ok(composeTab, 'compose tab exists')
  await act(async () => { composeTab.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  assert.match(text(), /收件人/, 'the compose form rendered for a real state payload')

  // Empty-state copy must not be shown while a mailbox really exists.
  assert.doesNotMatch(text(), /还没有邮箱账号/)

  await act(async () => { root.unmount() })

  // Now the campaign detail screen, again with server-shaped data.
  const root2 = createRoot(document.getElementById('root'))
  await act(async () => {
    root2.render(React.createElement(CampaignPanel, {
      api, t: key => key, campaignId, close: () => {}, onChanged: async () => {},
    }))
  })
  assert.match(text(), /alice@example\.test/, 'the real draft recipient is shown')
  assert.match(text(), /你好 Alice，这是一封测试。/, 'the real rendered body is shown verbatim')
  const approveButtons = [...document.querySelectorAll('button')].filter(b => !b.disabled && /approve/i.test(b.textContent + b.className))
  assert.equal(approveButtons.length, 0, 'nothing can be approved before the review tick')

  await act(async () => { root2.unmount() })
  await new Promise(r => setTimeout(r, 0))
  globalThis.window = previous.window
  globalThis.document = previous.document
  if (hadNavigator) Object.defineProperty(globalThis, 'navigator', hadNavigator)
  else delete globalThis.navigator
  delete globalThis.IS_REACT_ACT_ENVIRONMENT
  dom.window.close()
})
