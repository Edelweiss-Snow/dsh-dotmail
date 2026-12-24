import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import React from 'react'

const here = path.dirname(fileURLToPath(import.meta.url))
const clientFile = path.join(here, '..', 'client.js')

/** Load client.js exactly the way DSH's module loader does, with a fake React. */
function loadClientBundle() {
  const registrations = []
  const styles = []
  const previous = globalThis.window
  globalThis.window = {
    __ModuleLoader__: {
      load({ id, factory, meta }) {
        registrations.push({ id, exports: factory(name => {
          if (name === 'react') return React
          throw new Error(`unexpected client require: ${name}`)
        }) })
        if (meta) styles.push(meta())
      },
    },
  }
  try {
    const source = fs.readFileSync(clientFile, 'utf8')
    // eslint-disable-next-line no-new-func
    new Function(source)()
  } finally {
    globalThis.window = previous
  }
  return { registrations, styles }
}

function fakeContext() {
  const slots = []
  const locales = []
  const ctx = {
    effect(fn) { const off = typeof fn === 'function' ? fn() : undefined; return typeof off === 'function' ? off : () => {} },
    locale: {
      register(ns, dicts) { locales.push({ ns, dicts }); return () => {} },
      bind: () => (key) => key,
    },
    slots: {
      inject(name, fn) { assert.ok(typeof fn === 'function'); return fn() },
      register(options, component) { slots.push({ options, component }); return () => {} },
    },
  }
  return { ctx, slots, locales }
}

test('client bundle loads through the DSH module loader and registers one panel plus its sidebar entry', () => {
  const { registrations, styles } = loadClientBundle()
  assert.equal(registrations.length, 1)
  const [{ id, exports }] = registrations
  assert.equal(id, '@edelweiss-snow/dsh-dotmail')
  assert.equal(exports.PANEL_ID, 'dotmail')
  assert.deepEqual(exports.inject, ['slots', 'locale'])
  assert.equal(typeof exports.apply, 'function')
  assert.equal(typeof exports.DotmailPage, 'function')

  const { ctx, slots, locales } = fakeContext()
  exports.apply(ctx)
  assert.equal(locales.length, 1)
  assert.equal(locales[0].ns, 'dotmail')
  assert.ok(locales[0].dicts.zh.title.includes('Dotmail'))
  assert.equal(slots.length, 3)
  const main = slots.find(s => s.options.name === 'main')
  const sidebar = slots.find(s => s.options.name === 'sidebar.panellist')
  const trailing = slots.find(s => s.options.name === 'sidebar.panellist.trailing')
  assert.ok(main, 'registers the main page slot')
  assert.ok(sidebar, 'registers a sidebar entry')
  assert.ok(trailing, 'registers the red dot at the end of the same sidebar row')
  assert.equal(main.options.key, 'dotmail', 'main slot key must equal the sidebar id')
  assert.equal(sidebar.options.id, 'dotmail')
  // The trailing slot is matched to the row by id, so it must be the same one:
  // a different id would leave the dot on no row at all.
  assert.equal(trailing.options.id, 'dotmail')
  assert.equal(typeof trailing.component, 'function')
  assert.equal(typeof sidebar.component, 'function')
  assert.equal(main.component, exports.DotmailPage)

  // Stylesheet injection is part of the module meta, not a <style> side effect.
  assert.equal(styles.length, 1)
  const css = styles[0].stylesheets['client.css'].text()
  assert.match(css, /\.dm-page/)
  assert.match(css, /--dsw-alias-bg-base/)
  assert.doesNotMatch(css, /position:\s*fixed/i, 'the page must stay inside its slot')
})

test('page renders a usable empty state, and approval UI cannot send without the review checkbox', async () => {
  const { registrations } = loadClientBundle()
  const { DotmailPage } = registrations[0].exports
  const ReactDOMServer = await import('react-dom/server')
  const api = new Proxy({}, { get: () => async () => ({}) })
  const t = key => ({
    title: 'Dotmail', subtitle: 'review then send', tabOverview: '概览', tabCompose: '写信',
    tabInbox: '收件箱', tabAccounts: '邮箱设置', refresh: '刷新', syncInbox: '收取', noAccounts: '还没有邮箱账号',
    addAccount: '添加邮箱账号', loading: '正在读取', campaignList: '发信记录', noCampaigns: '还没有',
    overviewCounts: '待批准', awaitingSend: '待发送', accepted: '已接受', newReplies: '新回复',
  })[key] ?? key
  const html = ReactDOMServer.renderToStaticMarkup(React.createElement(DotmailPage, {
    dotmail: { api, t, initialState: { accounts: [], campaigns: [], replies: [], counts: {} } },
  }))
  assert.match(html, /Dotmail/)
  assert.match(html, /还没有邮箱账号/)
  assert.match(html, /添加邮箱账号/)
  // Approval buttons are not part of the empty page: nothing can be sent blind.
  assert.doesNotMatch(html, /批准并立即发送/)
})

test('approval gate: send stays disabled until the human ticks the review checkbox, then sends that exact digest', async () => {
  const { registrations } = loadClientBundle()
  const { ApprovalBlock } = registrations[0].exports
  const { JSDOM } = await import('jsdom')
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://127.0.0.1:57901/' })
  // Node exposes `navigator` as a getter-only global; define/restore it safely.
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
    ticket: async () => ({
      campaignId: 'cmp_1', empty: false, digest: 'digest-abc', count: 1, mode: 'per_message',
      remainingDrafts: 0, preview: [{ kind: 'initial', to: 'alice@example.test', subject: '周五晚餐？', body: 'Alice 你好，周五晚上有空吗？' }],
    }),
    approve: async (body) => { calls.push(['approve', body]); return { approved: 1 } },
    run: async (body) => { calls.push(['run', body]); return { sent: [{ to: 'alice@example.test' }] } },
  }
  const t = key => key
  const root = createRoot(document.getElementById('root'))
  await act(async () => {
    root.render(React.createElement(ApprovalBlock, { api, t, campaignId: 'cmp_1', onDone: () => {} }))
  })
  const text = () => document.body.textContent
  assert.match(text(), /alice@example\.test/)
  assert.match(text(), /周五晚上有空吗/)
  const buttons = () => [...document.querySelectorAll('button')]
  const approveBtn = () => buttons().find(b => b.textContent === 'approveSend')
  const approveOnlyBtn = () => buttons().find(b => b.textContent === 'approveOnly')
  assert.ok(approveBtn() && approveOnlyBtn())
  assert.equal(approveBtn().disabled, true, 'send disabled before review')
  assert.equal(approveOnlyBtn().disabled, true, 'approve-only disabled before review')
  assert.equal(calls.length, 0)
  // Force a click while disabled: no network call may happen.
  approveBtn().dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
  await act(async () => { await new Promise(r => setTimeout(r, 0)) })
  assert.equal(calls.length, 0, 'disabled button cannot approve')

  const checkbox = document.querySelector('input[type=checkbox]')
  assert.ok(checkbox, 'the review checkbox exists')
  await act(async () => {
    // A real user click toggles the input; React's checkbox onChange is wired
    // to the click event, so `.click()` is the faithful interaction.
    checkbox.click()
  })
  assert.equal(approveBtn().disabled, false, 'review unlocks sending')
  await act(async () => {
    approveBtn().dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
    await new Promise(r => setTimeout(r, 0))
  })
  assert.deepEqual(calls[0], ['approve', { campaignId: 'cmp_1', digest: 'digest-abc', approved: true }])
  assert.deepEqual(calls[1], ['run', { campaignId: 'cmp_1' }])
  await act(async () => { await new Promise(r => setTimeout(r, 10)) })
  await act(async () => { root.unmount() })
  await new Promise(r => setTimeout(r, 0))
  globalThis.window = previous.window
  globalThis.document = previous.document
  if (hadNavigator) Object.defineProperty(globalThis, 'navigator', hadNavigator)
  else delete globalThis.navigator
  delete globalThis.IS_REACT_ACT_ENVIRONMENT
})

test('recipient parser accepts "email, name, key=value" and reports bad lines instead of guessing', () => {
  const { registrations } = loadClientBundle()
  const { parseRecipients } = registrations[0].exports
  const good = parseRecipients('alice@example.test, Alice, venue=青禾小馆\nbob@example.test, Bob, venue=Cedar, city=Osaka')
  assert.equal(good.errors.length, 0)
  assert.deepEqual(good.recipients.map(r => r.email), ['alice@example.test', 'bob@example.test'])
  assert.equal(good.recipients[0].name, 'Alice')
  assert.deepEqual(good.recipients[0].variables, { venue: '青禾小馆', name: 'Alice' })
  assert.equal(good.recipients[1].variables.city, 'Osaka')
  const bad = parseRecipients('not-an-email, X\nok@example.test, Y\nok@example.test, Z, bad key=1')
  assert.equal(bad.recipients.length, 2)
  assert.equal(bad.errors.length, 2)
})

test('account form: typing a known mailbox domain fills the servers, presets switch them, ports imply encryption', async () => {
  const { registrations } = loadClientBundle()
  const { AccountForm } = registrations[0].exports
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
  const api = { saveAccount: async () => ({}), testAccount: async () => ({ ok: true, checked: {} }) }
  const t = key => key
  const root = createRoot(document.getElementById('root'))
  await act(async () => { root.render(React.createElement(AccountForm, { api, t })) })

  const byPlaceholder = (placeholder) => document.querySelector(`input[placeholder="${placeholder}"]`)
  const emailInput = () => document.querySelector('.dm-form input[autocomplete="email"]')
  const numbers = () => [...document.querySelectorAll('input[type=number]')]
  const preset = (label) => [...document.querySelectorAll('.dm-preset')].find(b => b.textContent === label)
  const activePreset = () => document.querySelector('.dm-preset.is-active')
  const type = async (element, value) => {
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set
      setter.call(element, value)
      element.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })
  }

  // Nothing is prefilled before the human picks a provider or types an address.
  assert.equal(byPlaceholder('smtp.163.com').value, '')
  // IMAP inputs only exist once receiving is switched on.
  assert.equal(byPlaceholder('imap.163.com'), null)
  assert.equal(activePreset(), null)
  assert.equal(emailInput().placeholder, 'you@example.com', 'no provider chosen yet: stay neutral')

  // Typing a 163 address is enough: servers, ports and encryption fill in.
  await type(emailInput(), 'inkdatura@163.com')
  assert.equal(emailInput().placeholder, 'you@163.com', 'a detected 163 address may use a 163 example')
  assert.equal(byPlaceholder('smtp.163.com').value, 'smtp.163.com')
  assert.equal(byPlaceholder('imap.163.com').value, 'imap.163.com')
  assert.equal(numbers()[0].value, '465', 'SMTP 465 means direct TLS')
  assert.equal(numbers()[1].value, '993', 'IMAP 993 means direct TLS')
  assert.equal(activePreset()?.textContent, '163 / 126', 'the matching preset is shown as selected')
  assert.equal(byPlaceholder('work').value, 'inkdatura', 'account id is derived from the address')

  // A preset button rewrites the servers without touching the address.
  await act(async () => {
    preset('QQ 邮箱').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
  })
  assert.equal(byPlaceholder('smtp.163.com').value, 'smtp.qq.com')
  assert.equal(byPlaceholder('imap.163.com').value, 'imap.qq.com')
  assert.equal(activePreset()?.textContent, 'QQ 邮箱')
  assert.equal(emailInput().value, 'inkdatura@163.com', 'picking a preset keeps what was typed')
  assert.equal(emailInput().placeholder, 'you@qq.com', 'the placeholder example follows the picked provider')
  for (const [label, example] of [
    ['Gmail', 'you@gmail.com'], ['Outlook', 'you@outlook.com'],
    ['providerCustom', 'you@example.com'], ['163 / 126', 'you@163.com'], ['QQ 邮箱', 'you@qq.com'],
  ]) {
    await act(async () => { preset(label).dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
    assert.equal(emailInput().placeholder, example, `${label} must show its own example address`)
  }

  // Port 587 flips to STARTTLS, and the SMTP encryption checkbox reflects it.
  await type(numbers()[0], '587')
  const smtpChecks = [...document.querySelectorAll('.dm-advanced input[type=checkbox]')]
  assert.equal(smtpChecks[0].checked, false, '587 is not direct TLS')
  await type(numbers()[0], '465')
  assert.equal(smtpChecks[0].checked, true, 'back to 465 is direct TLS again')

  await act(async () => { root.unmount() })
  await new Promise(r => setTimeout(r, 0))
  globalThis.window = previous.window
  globalThis.document = previous.document
  if (hadNavigator) Object.defineProperty(globalThis, 'navigator', hadNavigator)
  else delete globalThis.navigator
  delete globalThis.IS_REACT_ACT_ENVIRONMENT
})

test('compose has no approval-mode picker: every send is one letter at a time', async () => {
  const { registrations } = loadClientBundle()
  const { Compose } = registrations[0].exports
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

  const created = []
  const api = { createCampaign: async (body) => { created.push(body); return { campaignId: 'cmp_1', added: [] } } }
  const state = { accounts: [{ id: 'work', email: 'me@163.com', name: 'Me', ready: true }] }
  const root = createRoot(document.getElementById('root'))
  await act(async () => {
    root.render(React.createElement(Compose, { api, t: key => key, state, onCreated: () => {} }))
  })

  // Per-message compose has no approval-mode picker: bulk send lives in its
  // own panel tab (batch-ui.test.js), so this screen just states its rule.
  assert.equal(document.querySelectorAll('.dm-seg-item').length, 0, 'no mode switch is offered')
  assert.match(document.querySelector('.dm-mode-note').textContent, /逐封|modePerMessage/)
  assert.equal(created.length, 0, 'rendering the compose screen created nothing')

  const setValue = async (element, value) => {
    await act(async () => {
      const proto = element.tagName === 'TEXTAREA' ? dom.window.HTMLTextAreaElement.prototype : dom.window.HTMLInputElement.prototype
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(element, value)
      element.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })
  }
  await setValue(document.querySelector('input[placeholder="subjectPh"]'), '周末有空吗')
  await setValue(document.querySelector('textarea.dm-editor-body'), '你好 {{name}}，周末有空吗？')
  // Recipients are added as chips, not typed into a blob.
  await setValue(document.querySelector('input.dm-to-input'), 'alice@example.test, Alice')
  await act(async () => {
    document.querySelector('.dm-to-add').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
    await new Promise(r => setTimeout(r, 0))
  })
  assert.equal(document.querySelectorAll('.dm-to-chip').length, 1, 'the address became a chip')
  assert.match(document.querySelector('.dm-to-chip').textContent, /alice@example\.test/)
  // Adding the same address again must not duplicate it.
  await setValue(document.querySelector('input.dm-to-input'), 'alice@example.test, Alice')
  await act(async () => {
    document.querySelector('.dm-to-add').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
    await new Promise(r => setTimeout(r, 0))
  })
  assert.equal(document.querySelectorAll('.dm-to-chip').length, 1, 'duplicates are skipped')

  const submit = [...document.querySelectorAll('button')].find(b => b.textContent === 'createDrafts')
  assert.ok(submit, 'the create button exists')
  await act(async () => {
    submit.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
    await new Promise(r => setTimeout(r, 0))
  })
  assert.equal(created.length, 1, 'the draft request was sent')
  assert.equal(created[0].policy.approvalMode, 'per_message', 'the panel asks the engine for per-message approval')
  assert.equal(created[0].recipients[0].email, 'alice@example.test')

  await act(async () => { root.unmount() })
  await new Promise(r => setTimeout(r, 0))
  globalThis.window = previous.window
  globalThis.document = previous.document
  if (hadNavigator) Object.defineProperty(globalThis, 'navigator', hadNavigator)
  else delete globalThis.navigator
  delete globalThis.IS_REACT_ACT_ENVIRONMENT
})

test('the sidebar dot renders nothing when the inbox is empty and one non-interactive badge otherwise', async () => {
  const { registrations } = loadClientBundle()
  const { DotmailPanelDot } = registrations[0].exports
  const ReactDOMServer = await import('react-dom/server')
  const t = key => ({ unreadDot: '有新邮件' })[key] ?? key

  const quiet = ReactDOMServer.renderToStaticMarkup(React.createElement(DotmailPanelDot, {
    dotmail: { t, initialUnread: 0, api: { unread: async () => ({ count: 0 }) } }, wide: true,
  }))
  assert.equal(quiet, '', 'no mail means the slot contributes nothing at all')

  const loud = ReactDOMServer.renderToStaticMarkup(React.createElement(DotmailPanelDot, {
    dotmail: { t, initialUnread: 2, api: { unread: async () => ({ count: 2 }) } }, wide: true,
  }))
  assert.match(loud, /dm-dot/)
  assert.match(loud, />2</, 'the dot says how many are waiting')
  // The row is already a button: the dot must stay decoration.
  assert.match(loud, /aria-hidden="true"/)
  assert.doesNotMatch(loud, /<button|<a\s/, 'no nested control inside the sidebar row button')

  // Collapsed into the rail the slot sits on top of an 18px icon, so the same
  // count must degrade to a bare point instead of overflowing the icon.
  const rail = ReactDOMServer.renderToStaticMarkup(React.createElement(DotmailPanelDot, {
    dotmail: { t, initialUnread: 2, api: { unread: async () => ({ count: 2 }) } }, wide: false,
  }))
  assert.match(rail, /dm-dot-rail/)
  assert.doesNotMatch(rail, />2</, 'the rail shows a point, not a number')
})

test('solid buttons and the unread badge read the theme\'s paired foreground, never a fixed white', () => {
  // The host themes --dsw-alias-brand-primary as near-black in light and
  // near-white in dark. Writing color:#fff next to it makes the dark theme a
  // white-on-white button. The paired label tokens flip with the fill:
  // label-primary-foreground is dark on light fills and light on dark fills
  // (the built-in primary and red buttons, and the numeric badge); label-on-color
  // is fixed white and is only for a permanently coloured fill.
  const { styles } = loadClientBundle()
  const css = styles[0].stylesheets['client.css'].text()
  const rule = selector => {
    const start = css.indexOf(selector + '{')
    assert.ok(start >= 0, `missing rule ${selector}`)
    return css.slice(start, css.indexOf('}', start) + 1)
  }
  const primary = rule('.dm-btn-primary')
  assert.match(primary, /background:var\(--dsw-alias-button-primary-fill,var\(--dsw-alias-brand-primary\)\)/)
  assert.match(primary, /color:var\(--dsw-alias-label-primary-foreground,#fff\)/)
  assert.doesNotMatch(primary, /color:#fff\b/)
  assert.doesNotMatch(rule('.dm-btn-primary:hover:not(:disabled)'), /filter:brightness/)
  assert.match(rule('.dm-btn-primary:hover:not(:disabled)'), /background:var\(--dsw-alias-button-primary-hover,var\(--dsw-alias-brand-primary\)\)/)
  for (const selector of ['.dm-btn-danger', '.dm-dot-mark']) {
    const text = rule(selector)
    assert.match(text, /color:var\(--dsw-alias-label-primary-foreground,#fff\)/, `${selector} must flip its text with the theme`)
    assert.doesNotMatch(text, /color:#fff\b/)
  }
  // No plugin rule may pin solid-control text to opaque white again.
  assert.doesNotMatch(css, /color:#fff(?:fff)?\b/i)
})
