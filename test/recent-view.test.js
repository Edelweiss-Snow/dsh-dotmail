import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { makeEngine, campaignWithRecipients, approveNext, incoming } from './helpers.js'

test('recent outbound campaign mail resolves to the exact sent body, including rows logged without messageId', async () => {
  const m = makeEngine()
  const c = await campaignWithRecipients(m.engine, [
    { email: 'Alice@Example.test', name: 'Alice', variables: { venue: 'Moss' } },
  ])
  await approveNext(m.engine, c.id)
  await m.engine.run({ campaignId: c.id })
  const sent = m.smtp.sent.at(-1)
  const row = m.engine.listMessages({ direction: 'out' }).messages[0]
  const entry = m.store.state.mailLog.find(x => x.id === row.id)
  assert.equal(m.engine.readMessage({ id: row.id }).body, sent.body)
  assert.equal(entry.messageId, m.store.state.campaigns[c.id].messages[0].id, 'new rows bind directly to their campaign message')

  // 0.8.0 logged only metadata. Existing recent rows must remain readable.
  delete entry.messageId
  const legacy = m.engine.readMessage({ id: row.id })
  assert.equal(legacy.bodySource, 'campaign')
  assert.equal(legacy.body, sent.body)
  assert.equal(legacy.peer, 'alice@example.test')
  assert.equal(legacy.subject, sent.subject)
  assert.equal(legacy.at, entry.at)
})

test('reply logs snapshot the full sent text while old reply rows fall back to the saved reply body', async () => {
  const m = makeEngine()
  await m.engine.syncInbox({ accountId: 'test' })
  m.inbox.messages.push(incoming({ uid: 91, text: '周五下午三点可以吗？\n第二行。' }))
  await m.engine.syncInbox({ accountId: 'test' })
  const task = m.engine.listTasks({})[0]
  const reply = '周五下午三点可以，我会提前十分钟到。'
  const note = '— 我的邮件助手留'
  await m.engine.updateAssistantSettings('test', { disclosure: true, disclosureText: note })
  await m.engine.replyToTask({ taskId: task.id, body: reply })
  const sent = m.smtp.sent.at(-1)
  const row = m.engine.listMessages({ direction: 'out' }).messages[0]
  const entry = m.store.state.mailLog.find(x => x.id === row.id)
  assert.equal(entry.body, sent.body, 'the snapshot includes the optional closing note actually sent')
  assert.equal(entry.body, `${reply}\n\n${note}`)
  assert.equal(m.engine.readMessage({ id: row.id }).body, sent.body)

  // Legacy replies stored only task.replyBody (no self-intro/disclosure).
  delete entry.body
  delete entry.attachments
  const legacy = m.engine.readMessage({ id: row.id })
  assert.equal(legacy.bodySource, 'reply_draft')
  assert.equal(legacy.body, reply)
  assert.doesNotMatch(legacy.body, /AI 助手自动处理并发送/)

  // The incoming side of the recent list opens from its stored task.
  const inboundRow = m.engine.listMessages({ direction: 'in' }).messages[0]
  const inbound = m.engine.readMessage({ id: inboundRow.id })
  assert.equal(inbound.direction, 'in')
  assert.equal(inbound.bodySource, 'task')
  assert.equal(inbound.body, '周五下午三点可以吗？\n第二行。')
  assert.equal(inbound.untrustedContent, true)

  // Deleting the received task cannot make its sent reply pretend to have a body.
  await m.engine.deleteMessage({ id: inboundRow.id })
  const gone = m.engine.readMessage({ id: row.id })
  assert.equal(gone.bodySource, null)
  assert.equal(gone.bodyOmittedReason, 'deleted_task')
  assert.equal(gone.body, '')
})

test('self-test snapshots its sent body, and malformed or unknown ids are refused', async () => {
  const m = makeEngine()
  const result = await m.engine.sendSelfTest({ accountId: 'test' })
  const sent = m.smtp.sent.at(-1)
  const row = m.engine.listMessages({ direction: 'out' }).messages[0]
  assert.equal(row.id.startsWith('mail_'), true)
  const detail = m.engine.readMessage({ id: row.id })
  assert.equal(detail.bodySource, 'saved')
  assert.equal(detail.body, sent.body)
  assert.equal(result.sent, true)
  assert.throws(() => m.engine.readMessage({ id: '' }), e => e.code === 'INVALID_INPUT')
  assert.throws(() => m.engine.readMessage({ id: 'task:ghost' }), e => e.code === 'MESSAGE_NOT_FOUND')
  assert.throws(() => m.engine.readMessage({ id: 'mail_ghost' }), e => e.code === 'MESSAGE_NOT_FOUND')
})

test('an old selftest or campaign row with no remaining body is reported as unavailable', async () => {
  const m = makeEngine()
  await m.engine.sendSelfTest({ accountId: 'test' })
  const row = m.engine.listMessages({ direction: 'out' }).messages[0]
  const entry = m.store.state.mailLog.find(x => x.id === row.id)
  delete entry.body // a 0.8.0 self-test row
  const detail = m.engine.readMessage({ id: row.id })
  assert.equal(detail.bodySource, null)
  assert.equal(detail.bodyOmittedReason, 'legacy_record')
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

test('最近邮件 opens the stored sent content in a panel, and explains why an old row has no body', async () => {
  const { RecentEmails } = loadClientBundle()
  const calls = []
  const dict = {
    viewMessage: '查看', hideMessage: '收起', deleteRecord: '删除', noSubject: '(无主题)',
    recentTitle: '最近邮件', recentHelp: '说明', recentSearch: '搜索', recentSearchPh: '搜索地址、名字或主题',
    recentAll: '全部', recentOnlyIn: '只看收到', recentOnlyOut: '只看发出',
    recentCount: '共 {n} 条', dirIn: '收到', dirOut: '发出',
    messageDetailTitle: '邮件内容', detailTo: '收件人', detailFrom: '发件人', detailCc: '抄送',
    detailSubject: '主题', detailTime: '时间', detailAttachmentsNote: '附件只显示了文件名；原文件不保存在这里。',
    detailUnavailable: '这条旧记录没有保存正文。',
  }
  const t = key => dict[key] ?? key
  const at = Date.UTC(2026, 11, 24, 8, 25, 29)
  const returned = {
    mail_new: {
      id: 'mail_new', direction: 'out', peer: 'alice@example.test', subject: '周末有空吗', at,
      body: 'Alice 你好，\n周六下午三点见。', bodySource: 'campaign', attachments: [{ filename: '菜单.pdf', size: 2048 }],
    },
    mail_old: {
      id: 'mail_old', direction: 'out', peer: 'bob@example.test', subject: '旧邮件', at,
      body: '', bodySource: null, bodyOmittedReason: 'legacy_record',
    },
  }
  const state = {
    messages: [
      { id: 'mail_new', direction: 'out', peer: 'alice@example.test', subject: '周末有空吗', at },
      { id: 'mail_old', direction: 'out', peer: 'bob@example.test', subject: '旧邮件', at: at - 1000 },
    ],
    messagesTotal: 2, messagesHasMore: false,
  }
  const api = { messageDetail: async ({ id }) => { calls.push(id); return returned[id] } }
  const target = await mount(RecentEmails, { api, t, state })
  try {
    let views = [...document.querySelectorAll('button')].filter(button => button.textContent === '查看')
    assert.equal(views.length, 2)
    await target.click(views[0], 5)
    assert.deepEqual(calls, ['mail_new'])
    const shown = document.querySelector('[data-message-detail="mail_new"]')
    assert.ok(shown)
    assert.match(shown.textContent, /alice@example\.test/)
    assert.match(shown.textContent, /周末有空吗/)
    assert.equal(shown.querySelector('pre.dm-inbox-body').textContent, 'Alice 你好，\n周六下午三点见。')
    assert.match(shown.textContent, /菜单\.pdf/)
    assert.match(shown.textContent, /附件只显示了文件名/)

    await target.click(shown.querySelector('button'), 0)
    assert.equal(document.querySelector('[data-message-detail]'), null)

    // Clicking the row text itself opens the same viewer, not only the View button.
    const rowText = document.querySelectorAll('.dm-list-main')[1]
    assert.equal(rowText.tagName, 'BUTTON')
    await target.click(rowText, 5)
    const old = document.querySelector('[data-message-detail="mail_old"]')
    assert.ok(old)
    assert.equal(old.querySelector('pre.dm-inbox-body'), null)
    assert.match(old.textContent, /这条旧记录没有保存正文/)
    assert.deepEqual(calls, ['mail_new', 'mail_old'])
  } finally {
    await target.close()
  }
})
