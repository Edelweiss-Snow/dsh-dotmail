import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * The four things you can do to a mailbox have to look like things you can do.
 * They used to be borderless text, so "暂停邮箱" read as a label and a click
 * looked like nothing happened. They are buttons now, they carry a working
 * state while the engine answers, and clicking them really calls the route.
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

const t = key => key

const panelAccount = (over = {}) => ({
  id: 'inkdatura@163.com', email: 'inkdatura@163.com', name: 'inkdatura@163.com',
  role: 'assistant', ready: true, imap: true, paused: false, source: 'panel', ...over,
})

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

test('all four mailbox actions are buttons, none of them invisible text', async () => {
  const { AccountList } = loadClient()
  const { renderToStaticMarkup } = await import('react-dom/server')
  const html = renderToStaticMarkup(React.createElement(AccountList, {
    api: {}, t,
    state: { accounts: [panelAccount()] },
    onEdit: () => {}, refresh: () => {}, setError: () => {},
  }))

  const buttons = html.match(/<button[^>]*class="dm-btn[^"]*"[^>]*>/g) ?? []
  assert.equal(buttons.length, 4, 'pause, role, edit and delete are all buttons')
  assert.equal(buttons.some(tag => tag.includes('dm-btn-ghost')), false, 'none of them is styled as plain text')
  assert.match(html, /dm-account-actions/)
})

test('clicking 暂停邮箱 calls the route with the opposite of the current state', async () => {
  const { AccountList } = loadClient()
  const calls = []
  await withDom(async (dom) => {
    const { createRoot } = await import('react-dom/client')
    const { act } = await import('react')
    const root = createRoot(dom.window.document.getElementById('root'))
    const api = {
      setAccountPaused: async body => { calls.push(['pause', body]) },
      setAccountRole: async body => { calls.push(['role', body]) },
      deleteAccount: async body => { calls.push(['delete', body]) },
    }
    const error = []
    await act(async () => {
      root.render(React.createElement(AccountList, {
        api, t, state: { accounts: [panelAccount()] },
        onEdit: () => { calls.push(['edit']) }, refresh: () => {}, setError: e => error.push(e),
      }))
    })

    const buttons = [...dom.window.document.querySelectorAll('.dm-account-actions button')]
    assert.equal(buttons.length, 4)
    assert.equal(buttons[0].textContent, 'pause')

    await act(async () => { buttons[0].dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
    await act(async () => { await new Promise(r => setTimeout(r, 0)) })

    assert.deepEqual(calls[0], ['pause', { accountId: 'inkdatura@163.com', paused: true }], 'the click reached the engine')
    assert.deepEqual(error.filter(Boolean), [], 'nothing failed on the way to the engine')

    await act(async () => { root.unmount() })
  })
})

test('a paused mailbox offers 恢复, and the role and delete buttons route to their own calls', async () => {
  const { AccountList } = loadClient()
  const calls = []
  await withDom(async (dom) => {
    const { createRoot } = await import('react-dom/client')
    const { act } = await import('react')
    const root = createRoot(dom.window.document.getElementById('root'))
    const api = {
      setAccountPaused: async body => { calls.push(['pause', body]) },
      setAccountRole: async body => { calls.push(['role', body]) },
      deleteAccount: async body => { calls.push(['delete', body]) },
    }
    await act(async () => {
      root.render(React.createElement(AccountList, {
        api, t, state: { accounts: [panelAccount({ paused: true, role: 'personal' })] },
        onEdit: () => { calls.push(['edit']) }, refresh: () => {}, setError: () => {},
      }))
    })

    const doc = dom.window.document
    assert.equal(doc.querySelector('.dm-account-actions button').textContent, 'resume')
    assert.match(doc.querySelector('.dm-account').textContent, /pausedBadge/, 'the row says it is paused')

    const buttons = [...doc.querySelectorAll('.dm-account-actions button')]
    await act(async () => { buttons[1].dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
    await act(async () => { await new Promise(r => setTimeout(r, 0)) })
    assert.deepEqual(calls.at(-1), ['role', { accountId: 'inkdatura@163.com', role: 'assistant' }])

    await act(async () => { buttons[3].dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
    await act(async () => { await new Promise(r => setTimeout(r, 0)) })
    assert.deepEqual(calls.at(-1), ['delete', { accountId: 'inkdatura@163.com' }])

    await act(async () => { root.unmount() })
  })
})

test('while the engine is answering the row shows it is busy instead of going dead', async () => {
  const { AccountList } = loadClient()
  await withDom(async (dom) => {
    const { createRoot } = await import('react-dom/client')
    const { act } = await import('react')
    const root = createRoot(dom.window.document.getElementById('root'))
    let release
    const api = {
      setAccountPaused: () => new Promise(resolve => { release = resolve }),
      setAccountRole: async () => {},
      deleteAccount: async () => {},
    }
    await act(async () => {
      root.render(React.createElement(AccountList, {
        api, t, state: { accounts: [panelAccount()] },
        onEdit: () => {}, refresh: () => {}, setError: () => {},
      }))
    })
    const buttons = () => [...dom.window.document.querySelectorAll('.dm-account-actions button')]
    await act(async () => { buttons()[0].dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
    assert.equal(buttons().every(b => b.disabled), true, 'every action is disabled while one runs')

    await act(async () => { release(); await new Promise(r => setTimeout(r, 0)) })
    assert.equal(buttons().some(b => b.disabled), false, 'and they come back')

    await act(async () => { root.unmount() })
  })
})
