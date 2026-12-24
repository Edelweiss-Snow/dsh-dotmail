import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeEngine, incoming, fakeComposer } from './helpers.js'
import { createDotmailHttpHandler } from '../src/http.js'

/**
 * The panel paths the 0.7.2 review found untested: pressing Save had been
 * writing back an empty address list and dropping draft-first on the floor.
 * These tests drive the real React components against the real engine over
 * the real HTTP handler. No browser and no network beyond loopback fakes.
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

const client = loadClient()
const t = key => client.zh[key] ?? key

async function withDom(fn) {
  const { JSDOM } = await import('jsdom')
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://127.0.0.1:57901/' })
  const hadNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const previous = { window: globalThis.window, document: globalThis.document }
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true, writable: true })
  dom.window.HTMLElement.prototype.scrollIntoView = () => {}
  dom.window.confirm = () => true
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  try { return await fn(dom) } finally {
    globalThis.window = previous.window
    globalThis.document = previous.document
    if (hadNavigator) Object.defineProperty(globalThis, 'navigator', hadNavigator)
    else delete globalThis.navigator
    delete globalThis.IS_REACT_ACT_ENVIRONMENT
  }
}

function httpClient(engine, configuredAccountIds = []) {
  const handler = createDotmailHttpHandler({ engine, configuredAccountIds })
  return async (route, body) => {
    const res = {
      statusCode: 0, headers: {}, body: '', writableEnded: false, headersSent: false,
      setHeader(k, v) { this.headers[k] = v },
      end(s) { this.body = s; this.writableEnded = true },
    }
    await handler({
      method: body === undefined ? 'GET' : 'POST', url: `/api/dotmail/${route}`,
      headers: { host: '127.0.0.1:1', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      async *[Symbol.asyncIterator]() { if (body !== undefined) yield Buffer.from(JSON.stringify(body)) },
    }, res)
    const parsed = JSON.parse(res.body)
    if (!parsed.ok) { const e = new Error(parsed.error.message); e.code = parsed.error.code; throw e }
    return parsed.data
  }
}

// Drive the client's own apiFactory against the real handler, with a tiny
// fetch adapter: this exercises exactly the payloads the panel sends in a
// browser, not a hand-written imitation of them.
function realApi(engine, configuredAccountIds = []) {
  const handler = createDotmailHttpHandler({ engine, configuredAccountIds })
  const previousFetch = globalThis.fetch
  globalThis.fetch = async (url, options = {}) => {
    const path = String(url).replace(/^origin/, '')
    const method = options.method ?? 'GET'
    const body = options.body === undefined ? undefined : String(options.body)
    const res = { statusCode: 0, headers: {}, body: '', writableEnded: false, headersSent: false,
      setHeader() {}, end(s) { this.body = s ?? ''; this.writableEnded = true } }
    await handler({
      method, url: path, headers: { host: '127.0.0.1:57901', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      async *[Symbol.asyncIterator]() { if (body !== undefined) yield Buffer.from(body) },
    }, res)
    return { ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, async json() { return JSON.parse(res.body) } }
  }
  return { api: client.apiFactory(t), restore: () => { globalThis.fetch = previousFetch } }
}

const mount = async (Component, props) => {
  const { createRoot } = await import('react-dom/client')
  const { act } = await import('react')
  const root = createRoot(globalThis.document.getElementById('root'))
  await act(async () => { root.render(React.createElement(Component, props)) })
  return { root, act }
}

const click = async (dom, node, act) => {
  await act(async () => { node.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
}

const setCheckbox = async (dom, input, checked, act) => {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'checked').set
    setter.call(input, checked)
    input.dispatchEvent(new dom.window.Event('click', { bubbles: true }))
  })
}

const setInput = async (dom, input, value, act) => {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set
    setter.call(input, value)
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
}

function withRealApi(engine, configured, fn) {
  const { api, restore } = realApi(engine, configured)
  return withDom(async dom => { try { return await fn(dom, api) } finally { restore() } })
}

test('the real settings form echoes your address, saves draft-first, and does not erase the address on save', async () => {
  const m = makeEngine({ composer: fakeComposer({ body: '好的。' }) })
  await m.engine.updateSettings({ trustedSenders: ['boss@example.test'] })
  await withRealApi(m.engine, ['test'], async (dom, api) => {
    const snapshot = await api.state()
    const { root, act } = await mount(client.AssistantSettings, {
      api, t, state: snapshot, onChanged: async () => {}, setError: () => {},
    })
    const doc = dom.window.document
    const owner = doc.querySelector('input[autocomplete="email"]')
    assert.equal(owner.value, 'boss@example.test', 'the address is shown in the form, not an empty box')
    // Checkbox order: ccOwner, disclosure, draftFirst, memory.
    const boxes = [...doc.querySelectorAll('input[type="checkbox"]')]
    assert.equal(boxes.length, 4)
    assert.equal(boxes[1].checked, false, 'the custom closing note is off by default')
    assert.equal(boxes[2].checked, false)
    const noteInput = doc.querySelector(`input[placeholder="${t('disclosureTextPh')}"]`)
    assert.ok(noteInput, 'the custom wording field is present')
    assert.equal(noteInput.value, '', 'there is no prefilled AI sentence')
    await setCheckbox(dom, boxes[1], true, act)
    await setCheckbox(dom, boxes[2], true, act)
    const saveButton = () => [...doc.querySelectorAll('button')].find(b => b.textContent === t('saveSettings'))
    await click(dom, saveButton(), act)
    await act(async () => { await new Promise(r => setTimeout(r, 0)) })
    assert.equal(doc.querySelector('[role="alert"]')?.textContent, t('disclosureRequired'), 'ticking the note without wording is explained in the form')
    let stored = m.engine.listAssistants().find(a => a.accountId === 'test')
    assert.equal(stored.disclosure, false, 'an empty note does not save an enabled option')
    assert.equal(stored.draftFirst, false, 'the rejected save stores nothing')

    await setInput(dom, noteInput, '— 我的邮件助手', act)
    assert.equal(boxes[1].checked, true, 'editing the wording leaves the opt-in checkbox as the owner set it')
    await click(dom, saveButton(), act)
    await act(async () => { await new Promise(r => setTimeout(r, 0)) })
    assert.equal(doc.querySelector('[role="alert"]'), null)
    stored = m.engine.listAssistants().find(a => a.accountId === 'test')
    assert.equal(stored.disclosure, true, 'ticking the option and pressing Save stores it')
    assert.equal(stored.disclosureText, '— 我的邮件助手', 'the owner-written wording is saved verbatim')
    assert.equal(stored.draftFirst, true, 'ticking draft-first and pressing Save stores it')
    assert.deepEqual(stored.trustedSenders, ['boss@example.test'], 'and Save did not empty your address')
    assert.equal(m.engine.assistantFor('test').memory, true, 'untouched memory stays on')
    assert.equal(m.engine.assistantFor('test').disclosureText, '— 我的邮件助手')
    await act(async () => { root.unmount() })
  })
})

test('the inbox explains missing body text, why a draft waited, who a reply reaches, and reassess re-judges a stored letter', async () => {
  const m = makeEngine({ composer: fakeComposer({ body: '补好原则之后的回信。' }) })
  const api = realApi(m.engine, ['test']).api
  await m.engine.updateSettings({ replyMode: 'review', trustedSenders: ['boss@example.test'] })
  await m.engine.syncInbox({ accountId: 'test' })
  m.inbox.messages.push(incoming({
    uid: 71, from: [{ address: 'buyer@example.test' }], to: [{ address: 'owner@example.test' }],
    cc: [], subject: '需要报价', text: '', messageId: '<ui-1@x>',
  }))
  await m.engine.syncInbox({ accountId: 'test' })
  const first = m.engine.listTasks({})
  assert.equal(first.length, 1)
  const taskId = m.engine.listTasks({})[0].id
  // Give the task the stored body note the IMAP parser would have supplied.
  m.store.state.tasks[taskId].bodyNote = 'empty_body'
  // Add a matching rule directly to storage so the UI is the only path that
  // gets to judge this waiting letter again (saving via the engine would
  // already re-judge it, which is covered by the engine tests).
  m.store.state.rules = { r1: { id: 'r1', enabled: true, from: 'buyer@example.test', subjectContains: '', bodyContains: '', replySubject: '', replyBody: '先应下来，价格由主人确认。', accountId: null, createdAt: 1, updatedAt: 1 } }

  await withDom(async (dom) => {
    let state = await api.state()
    const refresh = async () => { state = await api.state() }
    const { root, act } = await mount(client.Inbox, { api, t, state, onError: error => { throw new Error(error) }, onChanged: refresh })
    const doc = dom.window.document
    const row = doc.querySelector('.dm-inbox-row')
    // Buttons are React handlers; act() wrapper used by click covers the sync API.
    await click(dom, row, act)
    await act(async () => { await new Promise(r => setTimeout(r, 0)) })
    const text = () => doc.querySelector('.dm-inbox-read').textContent
    assert.match(text(), /没有可读的正文文字/, 'the empty letter says why it is empty')
    assert.match(text(), /buyer@example\.test/, 'the reader sees who the reply will reach')
    assert.match(text(), /草稿已写|等你/, 'the status no longer reads 待发送')
    assert.doesNotMatch(doc.querySelector('.dm-inbox-row').textContent, /待发送/, 'drafted is not confused with approved and waiting to send')

    const reassess = [...doc.querySelectorAll('.dm-inbox-reassess button')][0]
    assert.ok(reassess, 'there is a button to check waiting mail again')
    await click(dom, reassess, act)
    await act(async () => { await new Promise(r => setTimeout(r, 0)) })
    assert.equal(m.smtp.sent.length, 1, 'the button asked the engine and the rule now authorises a reply')
    assert.match(text(), /助手已经这样回复了/, 'the open letter reflects the new state without reopening it')
    await act(async () => { root.unmount() })
  })
})

test('manual "发送回信" from the inbox sends the human text even when the assistant is in draft-only mode', async () => {
  const m = makeEngine({ composer: fakeComposer({ body: '只写不发。' }) })
  const api = realApi(m.engine, ['test']).api
  await m.engine.updateSettings({ replyMode: 'manual', trustedSenders: ['boss@example.test'] })
  await m.engine.syncInbox({ accountId: 'test' })
  m.inbox.messages.push(incoming({ uid: 72, from: [{ address: 'boss@example.test' }], to: [{ address: 'owner@example.test' }], subject: '任务', text: '帮我回复一下。', messageId: '<ui-2@x>' }))
  await m.engine.syncInbox({ accountId: 'test' })
  const task = m.engine.listTasks({})[0]
  await m.engine.setTaskDraftOnly({ taskId: task.id, draftOnly: true })

  await withDom(async (dom) => {
    const state = await api.state()
    const { root, act } = await mount(client.Inbox, { api, t, state, onError: e => { throw new Error(e) }, onChanged: async () => {} })
    const doc = dom.window.document
    await click(dom, doc.querySelector('.dm-inbox-row'), act)
    await act(async () => { await new Promise(r => setTimeout(r, 0)) })
    const box = doc.querySelector('.dm-inbox-reply textarea')
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set
      setter.call(box, '我本人确认，周五可以。')
      box.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })
    const send = [...doc.querySelectorAll('.dm-inbox-reply button')].find(b => b.textContent === t('sendReply'))
    assert.equal(doc.querySelector('.dm-inbox-reply input[type="checkbox"]').checked, true, 'the draft-only box shows as ticked')
    await click(dom, send, act)
    await act(async () => { await new Promise(r => setTimeout(r, 0)) })
    assert.equal(m.smtp.sent.length, 1, 'a human-written reply is sent although the assistant was told not to auto-send')
    assert.match(m.smtp.sent[0].body, /我本人确认，周五可以。/)
    await act(async () => { root.unmount() })
  })
})
