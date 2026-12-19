import test from 'node:test'
import assert from 'node:assert/strict'
import { makeEngine, incoming, fakeSmtp, fakeComposer } from './helpers.js'

/**
 * Dotmail parity, part 1: mail you receive becomes a task, and the permission
 * mode decides whether it may be answered without a human.
 *   A = always ask, B = a matching rule may auto-reply (default), C = auto.
 */

async function withInbound(m, message) {
  // First poll only establishes the cursor; the second one reads real mail.
  await m.engine.syncInbox({ accountId: 'test' })
  m.inbox.messages.push(message)
  return m.engine.syncInbox({ accountId: 'test' })
}

test('a stranger emailing the mailbox becomes a task instead of being dropped', async () => {
  const m = makeEngine()
  const out = await withInbound(m, incoming({ uid: 11, from: [{ address: 'stranger@example.test', name: '路人' }], subject: '帮我订个位子', text: '周五晚上两个人' }))

  assert.equal(out.tasks.length, 1, JSON.stringify(out))
  const tasks = m.engine.listTasks({})
  assert.equal(tasks.length, 1)
  assert.equal(tasks[0].from, 'stranger@example.test')
  assert.equal(tasks[0].fromName, '路人')
  assert.equal(tasks[0].subject, '帮我订个位子')
  assert.equal(tasks[0].untrustedContent, true)
  const full = await m.engine.readTask({ taskId: tasks[0].id })
  assert.match(full.text, /周五晚上两个人/)
})

test('by default nothing is answered until a human looks', async () => {
  const m = makeEngine()
  assert.equal(m.engine.settings.replyMode, 'manual')
  const out = await withInbound(m, incoming({ uid: 12, text: '随便问问' }))

  assert.equal(m.smtp.sent.length, 0, 'nothing is sent without a rule')
  assert.equal(out.awaitingApproval.length, 1)
  assert.equal(out.awaitingApproval[0].reason, 'manual')
  assert.equal(m.engine.listTasks({})[0].status, 'new')
})

test('when the assistant answers by itself, an instruction shapes a reply only the model wrote', async () => {
  const composer = fakeComposer({ body: '好的，周五两位我记下了，稍后跟主人确认时间。' })
  const m = makeEngine({ composer })
  await m.engine.updateSettings({ replyMode: 'auto', ccOwner: true, selfIntro: '我是 Dot 助手。' })
  await m.engine.saveRule({
    from: 'alice@example.test', subjectContains: '预订', replyBody: '这类信先应下来，再转告主人确认时间。',
  })
  const out = await withInbound(m, incoming({ uid: 13, subject: 'Re: 预订周五', text: '帮我订周五两位' }))

  assert.equal(out.autoReplied.length, 1, JSON.stringify(out))
  const sent = m.smtp.sent[0]
  assert.equal(sent.to, 'alice@example.test')
  assert.deepEqual(sent.cc, ['owner@example.test'], 'the owner stays in cc by default')
  assert.match(sent.body, /^我是 Dot 助手。/)
  assert.match(sent.body, /周五两位我记下了/, 'the model text is sent verbatim')
  assert.doesNotMatch(sent.body, /这类信先应下来/, 'the instruction is guidance, never a template')
  assert.equal(composer.calls.length, 1)
  assert.equal(composer.calls[0].rule.replyBody, '这类信先应下来，再转告主人确认时间。')
  assert.equal(composer.calls[0].task.from, 'alice@example.test')
  assert.equal(sent.inReplyTo, '<reply-13@example.test>', 'the reply stays in the same thread')
  assert.equal(m.engine.listTasks({})[0].status, 'replied')
})

test('manual mode never auto-replies even when an instruction would match', async () => {
  const composer = fakeComposer()
  const m = makeEngine({ composer })
  await m.engine.updateSettings({ replyMode: 'manual' })
  await m.engine.saveRule({ from: 'alice@example.test', replyBody: '自动回复' })
  const out = await withInbound(m, incoming({ uid: 14 }))

  assert.equal(m.smtp.sent.length, 0)
  assert.equal(out.awaitingApproval[0].reason, 'manual')
  assert.equal(m.engine.listTasks({})[0].status, 'new')
  assert.equal(composer.calls.length, 0, 'the model is not even consulted in ask mode')
})

test('mode C answers everything, with a reply the model writes for that letter', async () => {
  const composer = fakeComposer({ body: '收到你的来信，我转告主人后会尽快回复你。' })
  const m = makeEngine({ composer })
  await m.engine.updateSettings({ replyMode: 'auto' })
  const out = await withInbound(m, incoming({ uid: 15, from: [{ address: 'anyone@example.test', name: '' }], text: '你好' }))

  assert.equal(out.autoReplied.length, 1, JSON.stringify(out))
  assert.equal(m.smtp.sent[0].to, 'anyone@example.test')
  assert.match(m.smtp.sent[0].body, /收到你的来信/)
  assert.equal(composer.calls[0].rule, null, 'no instruction matched, and that is allowed in mode C')
  assert.equal(composer.calls[0].task.text, '你好')
})

test('without a model nothing is auto-sent: the task waits for a human', async () => {
  const m = makeEngine()
  await m.engine.updateSettings({ replyMode: 'auto' })
  const out = await withInbound(m, incoming({ uid: 16 }))
  assert.equal(m.smtp.sent.length, 0)
  assert.equal(out.awaitingApproval[0].reason, 'no_model')
  assert.equal(m.engine.listTasks({})[0].status, 'new')
})

test('a model failure leaves the task for a human instead of inventing text', async () => {
  const m = makeEngine({ composer: fakeComposer({ fail: true }) })
  await m.engine.updateSettings({ replyMode: 'auto' })
  const out = await withInbound(m, incoming({ uid: 19 }))

  assert.equal(m.smtp.sent.length, 0)
  assert.equal(out.awaitingApproval[0].reason, 'compose_failed')
  assert.equal(m.engine.listTasks({})[0].status, 'new')
  const audit = await m.engine.auditLog({ limit: 50 })
  assert.ok(audit.some(a => a.type === 'auto_reply_compose_failed'), 'the failure is audited')
})

test('the daily auto-reply cap stops the loop even in mode C', async () => {
  const m = makeEngine({ composer: fakeComposer() })
  await m.engine.updateSettings({ replyMode: 'auto', autoReplyDaily: 1 })
  await m.engine.syncInbox({ accountId: 'test' })
  m.inbox.messages.push(incoming({ uid: 21, messageId: '<a@x>', from: [{ address: 'a@example.test' }] }))
  m.inbox.messages.push(incoming({ uid: 22, messageId: '<b@x>', from: [{ address: 'b@example.test' }] }))
  const out = await m.engine.syncInbox({ accountId: 'test' })

  assert.equal(m.smtp.sent.length, 1, 'only one auto reply went out')
  assert.equal(out.autoSkipped.filter(x => x.reason === 'auto_daily_limit').length, 1)
})

test('a suppressed sender is ignored rather than answered', async () => {
  const m = makeEngine({ composer: fakeComposer() })
  await m.engine.suppress({ accountId: 'test', email: 'gone@example.test', reason: 'opted out' })
  await m.engine.updateSettings({ replyMode: 'auto' })
  const out = await withInbound(m, incoming({ uid: 17, messageId: '<c@x>', from: [{ address: 'gone@example.test' }] }))

  assert.equal(m.smtp.sent.length, 0)
  assert.equal(out.autoSkipped[0].reason, 'suppressed')
  assert.equal(m.engine.listTasks({})[0].status, 'ignored')
})

test('rules can be edited, disabled and deleted', async () => {
  const m = makeEngine()
  const rule = await m.engine.saveRule({ from: 'a@example.test', replyBody: '一' })
  assert.equal(m.engine.listRules().length, 1)
  const disabled = await m.engine.saveRule({ id: rule.id, from: 'a@example.test', replyBody: '二', enabled: false })
  assert.equal(disabled.enabled, false)
  assert.equal(m.engine.matchRule({ from: 'a@example.test', subject: 'x', text: 'y' }), null, 'a disabled rule matches nothing')
  await m.engine.deleteRule({ ruleId: rule.id })
  assert.equal(m.engine.listRules().length, 0)
})

test('a rule with no conditions is refused', async () => {
  const m = makeEngine()
  await assert.rejects(m.engine.saveRule({ replyBody: '无条件' }), (e) => e.code === 'INVALID_INPUT')
})

test('a human can still answer a task directly, and it is threaded and cc-ed', async () => {
  const m = makeEngine()
  await m.engine.updateSettings({ permissionMode: 'A' })
  await withInbound(m, incoming({ uid: 18, subject: '借用会议室' }))
  const task = m.engine.listTasks({})[0]
  const sent = await m.engine.replyToTask({ taskId: task.id, body: '可以，下午两点。' })

  assert.equal(sent.to, 'alice@example.test')
  const wire = m.smtp.sent[0]
  assert.match(wire.subject, /^Re: 借用会议室/)
  assert.equal(wire.inReplyTo, '<reply-18@example.test>')
  assert.equal(m.engine.listTasks({})[0].status, 'replied')
  await assert.rejects(m.engine.replyToTask({ taskId: task.id, body: '再来一封' }), (e) => e.code === 'INVALID_INPUT')
})

test('the panel can tell whether the assistant has a model at all', () => {
  const withoutModel = makeEngine()
  assert.equal(withoutModel.engine.assistantStatus().ready, false)
  assert.equal(withoutModel.engine.assistantStatus().reason, 'no_model')

  const m = makeEngine({ composer: fakeComposer() })
  const status = m.engine.assistantStatus()
  assert.equal(status.ready, true)
  assert.equal(status.provider, 'test')
})

test('each mailbox has its own assistant, and replies carry the fixed AI disclosure', async () => {
  const composer = fakeComposer({ body: '收到，我去安排。' })
  const m = makeEngine({ composer })
  await m.engine.updateSettings({ replyMode: 'auto' })
  await m.engine.updateAssistantSettings('test', { name: '小助手', selfIntro: '我是小助手。', autoReplyDaily: 5, replyMode: 'auto' })

  const assistant = m.engine.assistantFor('test')
  assert.equal(assistant.name, '小助手')
  assert.equal(assistant.selfIntro, '我是小助手。')
  assert.equal(assistant.autoReplyDaily, 5)
  assert.equal(assistant.replyMode, 'auto')
  assert.equal(assistant.permissionMode, 'B', 'unset fields fall back to the global defaults')
  assert.equal(assistant.disclosure, true)

  await withInbound(m, incoming({ uid: 31 }))
  const body = m.smtp.sent[0].body
  assert.match(body, /^我是小助手。/)
  assert.match(body, /收到，我去安排。/)
  assert.match(body, /AI 助手/, 'the disclosure line is present by default')

  // The panel can report every assistant, and the model still writes the text.
  assert.equal(m.engine.listAssistants().length, 1)
  assert.equal(m.engine.listAssistants()[0].accountId, 'test')
})

test('the disclosure can be switched off per assistant, and instructions stay scoped to one mailbox', async () => {
  const m = makeEngine({ composer: fakeComposer({ body: '好的。' }) })
  await m.engine.updateAssistantSettings('test', { disclosure: false, replyMode: 'auto' })
  await withInbound(m, incoming({ uid: 32 }))
  assert.doesNotMatch(m.smtp.sent[0].body, /AI 助手/)

  const scoped = await m.engine.saveRule({ accountId: 'test', from: 'alice@example.test', replyBody: '只在这个邮箱生效' })
  assert.equal(m.engine.matchRule({ accountId: 'test', from: 'alice@example.test' })?.id, scoped.id)
  assert.equal(m.engine.matchRule({ accountId: 'other', from: 'alice@example.test' }), null, 'another mailbox does not inherit it')
  assert.equal(m.engine.listRules({ accountId: 'test' }).length, 1)
  await assert.rejects(m.engine.saveRule({ accountId: 'ghost', replyBody: 'x' }), (e) => e.code === 'ACCOUNT_UNAVAILABLE')
})

test('a personal mailbox is never polled, and the role can be switched back', async () => {
  const m = makeEngine({ composer: fakeComposer() })
  await m.engine.setAccountRole('test', 'personal')
  const out = await m.engine.syncInbox({})
  assert.equal(out.accounts[0].skipped, 'personal')
  assert.equal(m.engine.accountRole('test'), 'personal')

  await m.engine.setAccountRole('test', 'assistant')
  assert.equal(m.engine.accountRole('test'), 'assistant')
  await assert.rejects(m.engine.setAccountRole('ghost', 'assistant'), (e) => e.code === 'ACCOUNT_UNAVAILABLE')
})
