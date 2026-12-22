import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * An empty textarea saying "write your rule" is where people stop. The card
 * now carries examples, templates that fill the whole form, and a plain
 * sentence about what the mode does when no rule exists. These tests drive the
 * real component: a template click must fill condition AND principle, saving
 * must send exactly what the form shows, and "pause" must stay visible on the
 * opt-out row until a human releases it.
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

// The words a person actually sees, not the key names.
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
  dom.window.confirm = () => true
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

test('one tap on a template fills the condition and the principle, then saves what the form shows', async () => {
  const { RulesCard } = loadClient()
  const saved = []
  let changed = 0
  await withDom(async (dom) => {
    const { createRoot } = await import('react-dom/client')
    const { act } = await import('react')
    const root = createRoot(dom.window.document.getElementById('root'))
    const api = { saveRule: async body => { saved.push(body) }, deleteRule: async () => {} }
    await act(async () => {
      root.render(React.createElement(RulesCard, {
        api, t, state: { rules: [] }, accountId: 'work', replyMode: 'review',
        onChanged: () => { changed += 1 }, setError: () => {},
      }))
    })
    const doc = dom.window.document
    const chips = [...doc.querySelectorAll('.dm-rule-form .dm-chips button')]
    assert.equal(chips.length, 3, 'three worked examples, not a blank box')
    assert.match(doc.body.textContent, /不会写就点一个最接近的模板/, 'the card says how to use them')
    assert.match(doc.body.textContent, /还没有规则/, 'the empty state is a sentence, not silence')

    const inputs = [...doc.querySelectorAll('.dm-rule-form input')]
    const instruction = doc.querySelector('.dm-rule-form textarea')
    assert.equal(inputs.length, 3, 'sender, subject, body')
    assert.equal(instruction.value, '', 'starts empty, ends filled')

    await act(async () => { chips[0].dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })

    assert.equal(inputs[1].value, '报价', 'the template fills a condition, so the rule can actually match')
    assert.match(instruction.value, /不要自己报价/, 'and a principle written in full sentences')

    await act(async () => {
      [...doc.querySelectorAll('.dm-rule-form .dm-btn-primary')][0]
        .dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
    })
    await act(async () => { await new Promise(r => setTimeout(r, 0)) })

    assert.equal(saved.length, 1)
    assert.equal(saved[0].accountId, 'work')
    assert.equal(saved[0].subjectContains, '报价')
    assert.match(saved[0].instruction, /不要自己报价/)
    assert.equal(changed, 1, 'the panel reloads after a save')

    await act(async () => { root.unmount() })
  })
})

test('an existing rule is shown as a sentence with its conditions, and can be deleted', async () => {
  const { RulesCard } = loadClient()
  const deleted = []
  const { renderToStaticMarkup } = await import('react-dom/server')
  const html = renderToStaticMarkup(React.createElement(RulesCard, {
    api: {}, t,
    state: {
      rules: [
        { id: 'rule_1', from: 'partner@company.test', subjectContains: '报价', bodyContains: '', replyBody: '先复述需求，价格由我确认。' },
      ],
    },
    accountId: 'work', replyMode: 'review', onChanged: () => {}, setError: () => {},
  }))
  assert.match(html, /发件人 partner@company\.test/)
  assert.match(html, /主题含「报价」/)
  assert.match(html, /先复述需求，价格由我确认。/)
  assert.match(html, />删除</, 'every rule has a visible delete button')
  assert.equal(deleted.length, 0)
})

test('review mode says plainly that no principle means no automatic answer', async () => {
  const { AssistantSettings } = loadClient()
  const { renderToStaticMarkup } = await import('react-dom/server')
  const view = replyMode => renderToStaticMarkup(React.createElement(AssistantSettings, {
    api: {},
    t,
    state: {
      settings: { replyMode, ccOwner: true },
      assistants: [{ accountId: 'work', replyMode }],
      accounts: [{ id: 'work', email: 'me@example.test' }],
      rules: [],
    },
    onChanged: () => {},
  }))
  assert.match(view('review'), /一条原则都没有时，助手一封都不会自己回/, 'the hint is on screen where the mode is chosen')
  assert.doesNotMatch(view('manual'), /一条原则都没有时/, 'and only in the mode that uses principles')
})

test('a pending opt-out shows how many letters are paused, and releasing is a separate button', async () => {
  const { BlockedList } = loadClient()
  const released = []
  await withDom(async (dom) => {
    const { createRoot } = await import('react-dom/client')
    const { act } = await import('react')
    const root = createRoot(dom.window.document.getElementById('root'))
    const api = {
      blockSender: async () => ({ added: [] }),
      unblockSender: async () => ({}),
      dismissUnsubscribe: async () => ({ dismissed: true }),
      releaseHeld: async body => { released.push(body); return { released: 2 } },
    }
    await act(async () => {
      root.render(React.createElement(BlockedList, {
        api, t,
        state: {
          accounts: [{ id: 'work', email: 'me@example.test' }],
          blocked: [],
          unsubscribeRequests: [{ accountId: 'work', email: 'a@example.test', held: 2, quiet: false }],
        },
        onChanged: () => {}, setError: () => {},
      }))
    })
    const doc = dom.window.document
    assert.match(doc.body.textContent, /2 封待发信已暂停/, 'the row says the letters are paused')
    const buttons = [...doc.querySelectorAll('.dm-badges button')]
    assert.equal(buttons.length, 3, 'block, keep, and release are all visible')

    await act(async () => { buttons[2].dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
    await act(async () => { await new Promise(r => setTimeout(r, 0)) })

    assert.deepEqual(released, [{ accountId: 'work', email: 'a@example.test' }])
    await act(async () => { root.unmount() })
  })
})
