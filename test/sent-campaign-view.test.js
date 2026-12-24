import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { makeEngine, approveNext } from './helpers.js'

test('campaign detail carries the stored sent body without changing the campaign', async () => {
  const m = makeEngine()
  const note = '— 我的邮件助手'
  await m.engine.updateAssistantSettings('test', { disclosure: true, disclosureText: note })
  const c = await m.engine.createCampaign({ accountId: 'test', name: '已发信记录', subject: '给 {{name}} 的信', body: '你好 {{name}}。' })
  await m.engine.addRecipients({ campaignId: c.id, recipients: [{ email: 'alice@example.test', name: 'Alice' }] })
  await approveNext(m.engine, c.id)
  await m.engine.run({ campaignId: c.id })
  const sent = m.smtp.sent.at(-1)
  assert.equal(sent.body, `你好 Alice。\n\n${note}`)
  const detail = await m.engine.getCampaign({ campaignId: c.id, includeMessages: true })
  assert.equal(detail.messages[0].status, 'sent')
  assert.equal(detail.messages[0].body, sent.body, 'the viewer receives exactly what the campaign sent')
  assert.equal(detail.status, 'completed')
  const metadataOnly = await m.engine.getCampaign({ campaignId: c.id })
  assert.equal(metadataOnly.messages, undefined, 'bodies only go out when message details are requested')
})

function loadClientBundle() {
  const exports = []
  const previous = globalThis.window
  globalThis.window = {
    __ModuleLoader__: {
      load({ factory }) {
        exports.push(factory(name => {
          if (name === 'react') return React
          throw new Error(`unexpected client require: ${name}`)
        }))
      },
    },
  }
  try {
    new Function(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'client.js'), 'utf8'))()
  } finally {
    globalThis.window = previous
  }
  assert.equal(exports.length, 1)
  return exports[0]
}

async function mount(Component, props) {
  const { JSDOM } = await import('jsdom')
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://127.0.0.1:57901/' })
  const hadNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const previous = { window: globalThis.window, document: globalThis.document }
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true, writable: true })
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const { createRoot } = await import('react-dom/client')
  const { act } = await import('react')
  const root = createRoot(document.getElementById('root'))
  await act(async () => { root.render(React.createElement(Component, props)) })
  const click = async (element, ms = 0) => {
    await act(async () => {
      element.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      await new Promise(resolve => setTimeout(resolve, ms))
    })
  }
  const close = async () => {
    await act(async () => { root.unmount() })
    await new Promise(resolve => setTimeout(resolve, 0))
    globalThis.window = previous.window
    globalThis.document = previous.document
    if (hadNavigator) Object.defineProperty(globalThis, 'navigator', hadNavigator)
    else delete globalThis.navigator
    delete globalThis.IS_REACT_ACT_ENVIRONMENT
  }
  return { dom, click, close }
}

test('发信记录 offers 查看内容 for sent campaigns and opens stored content from that row', async () => {
  const { DotmailPage, zh } = loadClientBundle()
  const t = key => zh[key] ?? key
  const body1 = 'Alice 你好，\n<b>这是原样正文</b>\n\n— 我的邮件助手'
  const body2 = 'Bob 你好，\n第二封正文\n\n— 我的邮件助手'
  const sentAt = Date.UTC(2026, 11, 24, 8, 25, 30)
  const state = {
    accounts: [{ id: 'work', email: 'owner@example.test', role: 'assistant', ready: true }],
    counts: { pendingDrafts: 1, awaitingSend: 0, accepted: 2, newReplies: 0 },
    campaigns: [
      { id: 'cmp_done', name: '已完成', accountId: 'work', status: 'completed', approvalMode: 'per_message', pendingDrafts: 0, counts: { sent: 2 }, updatedAt: sentAt },
      { id: 'cmp_waiting', name: '还没发', accountId: 'work', status: 'needs_approval', approvalMode: 'per_message', pendingDrafts: 1, counts: { draft: 1 }, updatedAt: sentAt - 1000 },
    ],
  }
  const detailCalls = []
  const detail = {
    campaign: {
      id: 'cmp_done', name: '已完成', accountId: 'work', status: 'completed', approvalMode: 'per_message', pendingDrafts: 0,
      attachments: [{ id: 'att1', filename: '安排.pdf', size: 2048 }],
      messages: [
        { id: 'm1', kind: 'initial', email: 'alice@example.test', subject: '第一封', status: 'sent', attempts: 1, sentAt, body: body1 },
        { id: 'm2', kind: 'initial', email: 'bob@example.test', subject: '第二封', status: 'sent', attempts: 1, sentAt, body: body2 },
      ],
    },
    ticket: { empty: true },
    replies: [],
  }
  const api = {
    state: async () => state,
    detail: async request => { detailCalls.push(request.campaignId); return detail },
    ticket: async () => ({ empty: true, count: 0, remainingDrafts: 0, reason: '没有待批准草稿。' }),
    tick: async () => ({ unread: 0 }),
  }
  const target = await mount(DotmailPage, { dotmail: { api, t, initialState: state } })
  try {
    const contentButtons = [...document.querySelectorAll('button')].filter(button => button.textContent === t('viewContent'))
    assert.equal(contentButtons.length, 1, 'only the campaign with sent messages gets 查看内容')
    assert.equal(contentButtons[0].closest('.dm-list-row').textContent.includes('还没发'), false)
    await target.click(contentButtons[0], 30)
    assert.deepEqual(detailCalls, ['cmp_done'])

    // Entering through 查看内容 shows the first sent message immediately.
    let shown = document.querySelector('[data-campaign-message="m1"]')
    assert.ok(shown, 'first sent body opens without another click')
    assert.equal(shown.querySelector('pre.dm-inbox-body').textContent, body1)
    assert.equal(shown.querySelector('b'), null, 'stored content is displayed as plain text, never as markup')
    assert.match(shown.textContent, /安排\.pdf/)
    assert.match(shown.textContent, /附件只显示了文件名/)
    assert.equal(document.querySelector('[data-campaign-message="m2"]'), null)
    let second = document.querySelector('[data-campaign-row="m2"] button')
    assert.equal(second.getAttribute('aria-expanded'), 'false')
    assert.equal(second.textContent, t('viewMessage'))

    await target.click(second, 5)
    assert.equal(document.querySelector('[data-campaign-message="m1"]'), null)
    shown = document.querySelector('[data-campaign-message="m2"]')
    assert.ok(shown)
    assert.equal(shown.querySelector('pre.dm-inbox-body').textContent, body2)
    second = document.querySelector('[data-campaign-row="m2"] button')
    assert.equal(second.getAttribute('aria-expanded'), 'true')
    assert.equal(second.textContent, t('hideMessage'))

    await target.click(second, 5)
    assert.equal(document.querySelector('[data-campaign-message]'), null, '收起 hides the body again')
    const closePanel = [...document.querySelectorAll('button')].find(button => button.textContent === t('close'))
    await target.click(closePanel, 10)
    const waiting = [...document.querySelectorAll('.dm-list-row')].find(row => row.textContent.includes('还没发'))
    assert.ok(waiting.querySelector('button.dm-list-open'), 'the overview row itself still opens campaign details')
  } finally {
    await target.close()
  }
})
