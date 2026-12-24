import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import React from 'react'

const here = path.dirname(fileURLToPath(import.meta.url))
const clientFile = path.join(here, '..', 'client.js')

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
    new Function(fs.readFileSync(clientFile, 'utf8'))()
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
  dom.window.HTMLElement.prototype.scrollIntoView = () => {}
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const { createRoot } = await import('react-dom/client')
  const { act } = await import('react')
  const root = createRoot(document.getElementById('root'))
  await act(async () => { root.render(React.createElement(Component, props)) })
  const flush = async (ms = 0) => { await act(async () => { await new Promise(resolve => setTimeout(resolve, ms)) }) }
  const type = async (element, value) => {
    await act(async () => {
      const proto = element.tagName === 'TEXTAREA' ? dom.window.HTMLTextAreaElement.prototype : dom.window.HTMLInputElement.prototype
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(element, value)
      element.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })
  }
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
  return { dom, root, act, flush, type, click, close }
}

const pageState = () => ({
  accounts: [{ id: 'work', email: 'me@example.test', name: 'Me', ready: true }],
  campaigns: [], replies: [], counts: { pendingDrafts: 0, awaitingSend: 0, accepted: 0, newReplies: 0 },
})

async function fillCompose(target) {
  await target.type(document.querySelector('input[placeholder="subjectPh"]'), '周末有空吗')
  await target.type(document.querySelector('textarea.dm-editor-body'), '{{name}} 你好，想约你在 {{venue}} 见面。回复 STOP 可停止联系。')
  await target.type(document.querySelector('input.dm-to-input'), 'alice@example.test, Alice, venue=Moss')
  await target.click(document.querySelector('.dm-to-add'))
  await target.flush()
}

test('batch Compose: one click calls batchSend with approvalMode=batch, never per-message createCampaign', async () => {
  const { Compose } = loadClientBundle()
  const batched = []
  const created = []
  const notices = []
  const result = {
    campaignId: 'cmp_batch', added: [{ email: 'alice@example.test' }],
    skipped: [{ email: 'bob@example.test', reason: 'suppressed' }], approved: 1,
    run: { sent: [{ to: 'alice@example.test' }] },
  }
  const api = {
    createCampaign: async body => { created.push(body); return { campaignId: 'wrong' } },
    batchSend: async body => { batched.push(body); return result },
  }
  const target = await mount(Compose, {
    api, t: key => key, state: pageState(), batch: true,
    onCreated: (id, out) => notices.push([id, out]),
  })
  try {
    assert.match(document.querySelector('.dm-mode-note').textContent, /batchModeHint/)
    const submit = [...document.querySelectorAll('button')].find(button => button.textContent === 'sendBatch')
    assert.ok(submit, 'the bulk-send button is labelled separately from per-message compose')
    assert.equal([...document.querySelectorAll('button')].some(button => button.textContent === 'createDrafts'), false)
    assert.equal(batched.length + created.length, 0)

    await fillCompose(target)
    await target.click(submit, 5)
    assert.equal(batched.length, 1)
    assert.equal(created.length, 0, 'bulk send must not first create an ordinary per-message campaign')
    assert.equal(batched[0].policy.approvalMode, 'batch')
    assert.equal(batched[0].subject, '周末有空吗')
    assert.deepEqual(batched[0].recipients, [{ email: 'alice@example.test', name: 'Alice', variables: { name: 'Alice', venue: 'Moss' } }])
    assert.equal(batched[0].accountId, 'work')
    assert.deepEqual(notices[0], ['cmp_batch', result], 'the result is handed back for progress/skip feedback')
  } finally {
    await target.close()
  }
})

test('Bulk send tab opens the batch composer, submits once, then shows progress and skips without an approval checkbox', async () => {
  const { DotmailPage } = loadClientBundle()
  const batched = []
  const detailCalls = []
  const dict = {
    tabBatch: '批量群发', batchHead: '批量群发', sendBatch: '批量发送', sendingBatch: '正在发送…',
    batchStarted: '批量群发已开始：已批准 {approved} 封，{accepted} 封已提交服务器。',
    batchSkipped: '已跳过 {n} 人（{details}）。', skippedSuppressed: '已退订或阻止',
    batchRunningHint: '批量群发正在并行发送整份名单，不设每轮封数上限，会按并发数和账号上限自动继续。',
  }
  const t = key => dict[key] ?? key
  const result = {
    campaignId: 'cmp_batch', added: [{ email: 'alice@example.test' }],
    skipped: [{ email: 'bob@example.test', reason: 'suppressed' }], approved: 1,
    run: { sent: [{ to: 'alice@example.test' }] },
  }
  const state = pageState()
  const detail = {
    campaign: {
      id: 'cmp_batch', accountId: 'work', name: '周末见面', status: 'active',
      approvalMode: 'batch', pendingDrafts: 0,
      messages: [
        { id: 'm1', email: 'alice@example.test', subject: '周末有空吗', status: 'sent', attempts: 1 },
        { id: 'm2', email: 'carol@example.test', subject: '周末有空吗', status: 'approved', attempts: 0 },
      ],
    },
  }
  const api = {
    state: async () => state,
    tick: async () => ({}),
    batchSend: async body => { batched.push(body); return result },
    detail: async body => { detailCalls.push(body); return detail },
    ticket: async () => { throw new Error('batch progress must not ask for another approval') },
    createCampaign: async () => { throw new Error('bulk tab must use the batch endpoint') },
  }
  const target = await mount(DotmailPage, { dotmail: { api, t, initialState: state } })
  try {
    const tabs = [...document.querySelectorAll('.dm-tab')]
    const batchTab = tabs.find(button => button.textContent === '批量群发')
    assert.ok(batchTab, 'the page offers a separate bulk-send tab next to per-message compose')
    await target.click(batchTab)
    assert.match(document.querySelector('.dm-mode-note').textContent, /batchModeHint/)
    const submit = [...document.querySelectorAll('.dm-mail-head button')].find(button => button.textContent === '批量发送')
    assert.ok(submit)

    await fillCompose(target)
    await target.click(submit, 20)
    await target.flush(5)
    assert.equal(batched.length, 1)
    assert.equal(batched[0].policy.approvalMode, 'batch')

    assert.equal(document.querySelector('.dm-h2')?.textContent, '周末见面', 'lands on the campaign detail straight after the one click')
    const notice = document.querySelector('.dm-note-good')?.textContent ?? ''
    assert.match(notice, /已批准 1 封/, notice)
    assert.match(notice, /已提交服务器/, notice)
    assert.match(notice, /已跳过 1 人/, notice)
    assert.match(notice, /已退订或阻止/, notice)
    assert.match(document.querySelector('.dm-note:not(.dm-note-good)')?.textContent ?? '', /批量群发正在并行发送整份名单/)
    assert.equal(document.querySelector('input[type=checkbox]'), null, 'an already-approved bulk send needs no further checkbox')
    assert.equal([...document.querySelectorAll('button')].some(button => ['approveSend', 'approveBatchSend'].includes(button.textContent)), false)
    assert.deepEqual(detailCalls, [{ campaignId: 'cmp_batch' }])
  } finally {
    await target.close()
  }
})

test('batch campaign with later-added pending drafts still requires review, with batch-specific wording', async () => {
  const { CampaignPanel } = loadClientBundle()
  const dict = {
    batchApprovalTitle: '本批发送确认',
    batchApprovalHelp: '这一次确认会批准本批所有待批准的草稿并开始发送。',
    approveBatchSend: '批准本批并开始发送', approveBatchOnly: '仅批准本批，稍后发送',
    batchPendingDrafts: '这批里后来增加的草稿还在等你批准。',
  }
  const t = key => dict[key] ?? key
  const ticket = {
    campaignId: 'cmp_batch', empty: false, digest: 'digest-pending', count: 1, mode: 'batch',
    remainingDrafts: 0, preview: [{ kind: 'initial', to: 'later@example.test', subject: '新增的一位', body: '后来补的草稿' }],
  }
  const calls = []
  const api = {
    detail: async () => ({
      campaign: {
        id: 'cmp_batch', accountId: 'work', name: '周末见面', status: 'active', approvalMode: 'batch',
        pendingDrafts: 1, messages: [{ id: 'm3', email: 'later@example.test', subject: '新增的一位', status: 'draft', attempts: 0 }],
      },
    }),
    ticket: async () => ticket,
    approve: async body => { calls.push(['approve', body]); return { approved: 1 } },
    run: async body => { calls.push(['run', body]); return { sent: 1 } },
  }
  const target = await mount(CampaignPanel, { api, t, campaignId: 'cmp_batch', close: () => {}, onChanged: () => {} })
  try {
    await target.flush(5)
    assert.equal(document.querySelector('input[type=checkbox]') !== null, true)
    assert.match(document.body.textContent, /本批发送确认/)
    assert.equal([...document.querySelectorAll('button')].some(button => button.textContent === '批准本批并开始发送'), true)
    assert.equal([...document.querySelectorAll('button')].some(button => button.textContent === '批准并立即发送'), false)
  } finally {
    await target.close()
  }
})
