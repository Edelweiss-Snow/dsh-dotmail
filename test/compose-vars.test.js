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

test('the insert button writes a Chinese slot, and the legend says what it becomes', async () => {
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
    const buttons = [...doc.querySelectorAll('.dm-editor-bar button.dm-tool')]
    assert.equal(buttons[0].textContent, t('varName'))

    await act(async () => { buttons[0].dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
    const body = doc.querySelector('.dm-editor-body')
    assert.equal(body.value, '{{收件人名字}}', 'the slot is readable, not {{name}}')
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
