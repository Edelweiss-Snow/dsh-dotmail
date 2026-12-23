import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Inserting a recipient name used to drop `{{name}}` into the body: correct for
 * the renderer, unreadable for a person writing a sentence. The compose panel
 * now inserts the Chinese slot, shows what each slot is replaced with for the
 * first recipient, and keeps the old English slots working for templates that
 * already exist.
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

const zh = loadClient().zh
const t = key => zh[key] ?? key

async function withDom(fn) {
  const { JSDOM } = await import('jsdom')
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://127.0.0.1:57901/' })
  const hadNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const previous = { window: globalThis.window, document: globalThis.document }
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true, writable: true })
  dom.window.HTMLElement.prototype.scrollIntoView = () => {}
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  try {
    return await fn(dom)
  } finally {
    globalThis.window = previous.window
    globalThis.document = previous.document
    if (hadNavigator) Object.defineProperty(globalThis, 'navigator', hadNavigator)
    else delete globalThis.navigator
    delete globalThis.IS_REACT_ACT_ENVIRONMENT
  }
}

function typeInto(dom, input, value) {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set
  setter.call(input, value)
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
}

test('the compose toolbar has no insert-variable buttons; typing a Chinese slot still gets the legend', async () => {
  const { Compose } = loadClient()
  await withDom(async (dom) => {
    const { createRoot } = await import('react-dom/client')
    const { act } = await import('react')
    const root = createRoot(dom.window.document.getElementById('root'))
    await act(async () => {
      root.render(React.createElement(Compose, {
        api: {}, t,
        state: { accounts: [{ id: 'work', email: 'me@example.test', ready: true }] },
        onCreated: () => {},
      }))
    })
    const doc = dom.window.document
    // The three confusing quick-insert buttons are gone: no recipient-name,
    // recipient-email or "another variable" buttons in the editor bar.
    const barText = [...doc.querySelectorAll('.dm-editor-bar button, .dm-editor-bar .dm-tool')].map(b => b.textContent)
    assert.ok(!barText.includes(t('varName')), 'no 收件人名字 button')
    assert.ok(!barText.includes(t('varEmail')), 'no 收件人邮箱 button')
    assert.equal(doc.querySelectorAll('.dm-editor-bar .dm-tool').length, 2, 'only choose-file and preview remain')

    // A slot typed by hand is still understood and explained.
    const body = doc.querySelector('.dm-editor-body')
    const setValue = Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set
    await act(async () => {
      setValue.call(body, '你好 {{收件人名字}}')
      body.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })
    assert.equal(body.value, '你好 {{收件人名字}}')
    assert.match(doc.querySelector('.dm-vars-used').textContent, /收件人名字/)
    assert.match(doc.querySelector('.dm-vars-used').textContent, new RegExp(t('varNoSample')), 'no recipient yet, so it says so')

    // Add one recipient: the legend now shows the value that will replace it.
    const toInput = doc.querySelector('.dm-to-input')
    await act(async () => { typeInto(dom, toInput, 'alice@example.test, 王小明') })
    await act(async () => { toInput.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
    const legend = doc.querySelector('.dm-vars-used').textContent
    assert.match(legend, /收件人名字 → 王小明/, 'the reader sees the real substitution')

    await act(async () => { root.unmount() })
  })
})

test('recipient lines accept Chinese variable names, and the name still becomes the name slot', () => {
  const { parseRecipients } = loadClient()
  const parsed = parseRecipients('alice@example.test, 王小明, 餐厅=青禾小馆')
  assert.deepEqual(parsed.errors, [])
  assert.equal(parsed.recipients.length, 1)
  assert.equal(parsed.recipients[0].name, '王小明')
  assert.equal(parsed.recipients[0].variables.name, '王小明')
  assert.equal(parsed.recipients[0].variables['餐厅'], '青禾小馆')
  // A malformed key is reported instead of being silently kept.
  const bad = parseRecipients('bob@example.test, 餐 厅=x')
  assert.equal(bad.recipients.length, 1)
  assert.deepEqual(bad.recipients[0].variables, {})
  assert.match(bad.errors[0], /变量名不合法/)
})
