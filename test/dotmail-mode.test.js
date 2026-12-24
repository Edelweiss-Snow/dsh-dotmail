import test from 'node:test'
import assert from 'node:assert/strict'
import { makeEngine, incoming, fakeSmtp, fakeComposer } from './helpers.js'

/**
 * Dotmail parity, part 1: mail you receive becomes a task, and the reply mode
 * decides whether it may be answered without a human.
 *   review = only mail a standing instruction of yours covers (Dotmail's
 *            auto-review), manual = everything waits. Those are the only two:
 *            there is no "answer everyone" mode to click by mistake.
 */

/** An instruction of yours that covers alice's mail, as the panel would save it. */
const aliceRule = (m, extra = {}) => m.engine.saveRule({
  from: 'alice@example.test',
  subjectContains: 'Re:',
  instruction: '这类信先应下来，再转告主人确认时间。',
  ...extra,
})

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

test('when a rule covers the letter, an instruction shapes a reply only the model wrote', async () => {
  const composer = fakeComposer({ body: '好的，周五两位我记下了，稍后跟主人确认时间。' })
  const m = makeEngine({ composer })
  await m.engine.updateSettings({ replyMode: 'review', ccOwner: true, selfIntro: '我是 Dot 助手。' })
  await m.engine.saveRule({
    from: 'alice@example.test', subjectContains: '预订', replyBody: '这类信先应下来，再转告主人确认时间。',
  })
  const out = await withInbound(m, incoming({ uid: 13, subject: 'Re: 预订周五', text: '帮我订周五两位' }))

  assert.equal(out.autoReplied.length, 1, JSON.stringify(out))
  const sent = m.smtp.sent[0]
  assert.deepEqual(sent.to, ['alice@example.test'], 'a task answer is addressed as a list')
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

test('an instruction that names only a subject still covers a stranger, and the model writes that reply', async () => {
  const composer = fakeComposer({ body: '收到你的来信，我转告主人后会尽快回复你。' })
  const m = makeEngine({ composer })
  await m.engine.updateSettings({ replyMode: 'review' })
  await m.engine.saveRule({ subjectContains: '合作', instruction: '先表示收到，再转告主人。' })
  const out = await withInbound(m, incoming({ uid: 15, from: [{ address: 'anyone@example.test', name: '' }], subject: 'Re: 合作', text: '你好' }))

  assert.equal(out.autoReplied.length, 1, JSON.stringify(out))
  assert.deepEqual(m.smtp.sent[0].to, ['anyone@example.test'])
  assert.match(m.smtp.sent[0].body, /收到你的来信/)
  assert.equal(composer.calls[0].rule.subjectContains, '合作')
  assert.equal(composer.calls[0].task.text, '你好')
})

test('without a model nothing is auto-sent: the task waits for a human', async () => {
  const m = makeEngine()
  await m.engine.updateSettings({ replyMode: 'review' })
  await aliceRule(m)
  const out = await withInbound(m, incoming({ uid: 16 }))
  assert.equal(m.smtp.sent.length, 0)
  assert.equal(out.awaitingApproval[0].reason, 'no_model')
  assert.equal(m.engine.listTasks({})[0].status, 'new')
})

test('a model failure leaves the task for a human instead of inventing text', async () => {
  const m = makeEngine({ composer: fakeComposer({ fail: true }) })
  await m.engine.updateSettings({ replyMode: 'review' })
  await aliceRule(m)
  const out = await withInbound(m, incoming({ uid: 19 }))

  assert.equal(m.smtp.sent.length, 0)
  assert.equal(out.awaitingApproval[0].reason, 'compose_failed')
  assert.equal(m.engine.listTasks({})[0].status, 'new')
  const audit = await m.engine.auditLog({ limit: 50 })
  assert.ok(audit.some(a => a.type === 'auto_reply_compose_failed'), 'the failure is audited')
})

test('the daily auto-reply cap stops the loop even when both letters are covered', async () => {
  const m = makeEngine({ composer: fakeComposer() })
  await m.engine.updateSettings({ replyMode: 'review', autoReplyDaily: 1 })
  await m.engine.saveRule({ from: 'a@example.test', instruction: '应下来' })
  await m.engine.saveRule({ from: 'b@example.test', instruction: '应下来' })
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
  await m.engine.updateSettings({ replyMode: 'review' })
  await m.engine.saveRule({ from: 'gone@example.test', instruction: '应下来' })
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

  assert.deepEqual(sent.to, ['alice@example.test'], 'a task answer is addressed as a list')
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

test('each mailbox has its own assistant, and replies have no default AI footer', async () => {
  const composer = fakeComposer({ body: '收到，我去安排。' })
  const m = makeEngine({ composer })
  await m.engine.updateSettings({ replyMode: 'review' })
  await aliceRule(m)
  await m.engine.updateAssistantSettings('test', { name: '小助手', selfIntro: '我是小助手。', autoReplyDaily: 5, replyMode: 'review' })

  const assistant = m.engine.assistantFor('test')
  assert.equal(assistant.name, '小助手')
  assert.equal(assistant.selfIntro, '我是小助手。')
  assert.equal(assistant.autoReplyDaily, 5)
  assert.equal(assistant.replyMode, 'review')
  assert.equal(assistant.permissionMode, 'B', 'unset fields fall back to the global defaults')
  assert.equal(assistant.disclosure, false, 'no AI note is enabled by default')
  assert.equal(assistant.disclosureText, '', 'there is no shipped fallback wording')

  await withInbound(m, incoming({ uid: 31 }))
  const body = m.smtp.sent[0].body
  assert.equal(body, '我是小助手。\n\n收到，我去安排。')
  assert.doesNotMatch(body, /AI 助手|自动处理并发送/)

  // The panel reports the opt-in note fields, while the model still writes the reply.
  assert.equal(m.engine.listAssistants().length, 1)
  assert.equal(m.engine.listAssistants()[0].accountId, 'test')
  assert.equal(m.engine.listAssistants()[0].disclosure, false)
  assert.equal(m.engine.listAssistants()[0].disclosureText, '')
})

test('a custom closing note is opt-in, actual text only, and instructions stay scoped to one mailbox', async () => {
  const m = makeEngine({ composer: fakeComposer({ body: '好的。' }) })
  await m.engine.updateSettings({ replyMode: 'review' })
  await m.engine.updateAssistantSettings('test', { replyMode: 'review' })
  // A boolean persisted by 0.8.1 must not revive the retired fixed sentence.
  m.store.state.assistants.test = { ...m.store.state.assistants.test, disclosure: true }
  assert.equal(m.engine.assistantFor('test').disclosure, false)
  assert.equal(m.engine.assistantFor('test').disclosureText, '')
  await assert.rejects(m.engine.updateAssistantSettings('test', { disclosure: true }), error => error.code === 'INVALID_INPUT')
  await assert.rejects(m.engine.updateAssistantSettings('test', { disclosure: true, disclosureText: 'x'.repeat(1001) }), error => error.code === 'INVALID_INPUT')
  await assert.rejects(m.engine.updateAssistantSettings('test', { disclosureText: 42 }), error => error.code === 'INVALID_INPUT')

  const custom = '— 这封回信由我的邮件助手协助发送。'
  const enabled = await m.engine.updateAssistantSettings('test', { disclosure: true, disclosureText: `  ${custom}\n  ` })
  assert.equal(enabled.disclosure, true)
  assert.equal(enabled.disclosureText, custom, 'outer whitespace is trimmed, custom wording is kept verbatim')
  await aliceRule(m, { accountId: 'test' })
  await withInbound(m, incoming({ uid: 32 }))
  assert.equal(m.smtp.sent[0].body, `好的。\n\n${custom}`)
  assert.doesNotMatch(m.smtp.sent[0].body, /AI 助手|自动处理并发送/)

  await m.engine.updateAssistantSettings('test', { disclosure: false })
  assert.equal(m.engine.assistantFor('test').disclosureText, custom, 'disabling keeps the wording for later')
  await withInbound(m, incoming({ uid: 33 }))
  assert.equal(m.smtp.sent[1].body, '好的。', 'disabled means no closing note at all')

  const scoped = await m.engine.saveRule({ accountId: 'test', from: 'alice@example.test', replyBody: '只在这个邮箱生效' })
  assert.equal(m.engine.matchRule({ accountId: 'test', from: 'alice@example.test' })?.id, scoped.id)
  assert.equal(m.engine.matchRule({ accountId: 'other', from: 'alice@example.test' }), null, 'another mailbox does not inherit it')
  // The instruction the earlier half of this test saved belongs to the same
  // mailbox, so the scoped list holds both and another mailbox holds neither.
  assert.equal(m.engine.listRules({ accountId: 'test' }).length, 2)
  assert.equal(m.engine.listRules({ accountId: 'other' }).length, 0)
  await assert.rejects(m.engine.saveRule({ accountId: 'ghost', replyBody: 'x' }), (e) => e.code === 'ACCOUNT_UNAVAILABLE')
})

test('the retired automatic footer is removed from unapproved legacy drafts, but approved or intentional text is kept', async () => {
  const phrase = '本邮件由 AI 助手自动处理并发送。'
  const m = makeEngine()
  const campaign = await m.engine.createCampaign({ accountId: 'test', name: '旧草稿', subject: '给 {{name}}', body: '你好 {{name}}。' })
  await m.engine.addRecipients({ campaignId: campaign.id, recipients: [
    { email: 'draft@example.test', name: '草案' },
    { email: 'approved@example.test', name: '已批' },
  ] })
  const messages = m.store.state.campaigns[campaign.id].messages
  messages[0].body = `你好 草案。\n\n${phrase}`
  messages[1].body = `你好 已批。\n\n${phrase}`
  messages[1].status = 'approved'
  messages[1].approvedAt = 1

  // The same words written in the user's own template must not be stripped.
  const template = await m.engine.createCampaign({ accountId: 'test', name: '有意保留', subject: '给 {{name}}', body: `你好 {{name}}。\n\n${phrase}` })
  await m.engine.addRecipients({ campaignId: template.id, recipients: [{ email: 'template@example.test', name: '模板' }] })
  m.store.commit()

  const reloaded = makeEngine({ dir: m.dir })
  const after = reloaded.store.state.campaigns[campaign.id].messages
  assert.equal(after[0].body, '你好 草案。', 'the machine-appended footer is gone from the unapproved draft')
  assert.equal(after[1].body, `你好 已批。\n\n${phrase}`, 'approved content is not rewritten after the fact')
  const preview = await reloaded.engine.previewCampaign({ campaignId: campaign.id })
  assert.equal(preview.preview.length, 1)
  assert.equal(preview.preview[0].to, 'draft@example.test')
  assert.equal(preview.preview[0].body, '你好 草案。', 'the new approval preview matches the body that would be sent')
  const intentional = reloaded.store.state.campaigns[template.id].messages[0]
  assert.equal(intentional.body, `你好 模板。\n\n${phrase}`, 'wording supplied by the template is left to its author')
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

test('a stranger is not answered just because the assistant is on: only a rule can let it write', async () => {
  const composer = fakeComposer({ body: '收到，我会转告主人。' })
  const m = makeEngine({ composer })
  await m.engine.updateSettings({ replyMode: 'review' })
  const out = await withInbound(m, incoming({ uid: 41, from: [{ address: 'stranger@example.test' }] }))

  assert.equal(out.autoReplied.length, 0, JSON.stringify(out))
  assert.equal(m.smtp.sent.length, 0, 'no instruction covers this stranger, so nothing leaves')
  assert.equal(composer.calls.length, 0, 'the model is not consulted without an authorising rule')
  assert.equal(out.awaitingApproval[0].reason, 'needs_authority')
})

test('machine mail waits for you even when a rule would cover a person', async () => {
  const composer = fakeComposer()
  const m = makeEngine({ composer })
  await m.engine.updateSettings({ replyMode: 'review' })
  // A deliberately broad instruction: it matches these senders, and the
  // machine-mail check still comes first.
  await m.engine.saveRule({ subjectContains: 'Re:', instruction: '应下来' })

  const news = await withInbound(m, incoming({
    uid: 43, from: [{ address: 'news@shop.example.test' }],
    subject: '本周特惠', text: '点此查看', automatedHints: 'newsletter',
  }))
  assert.equal(m.smtp.sent.length, 0)
  assert.equal(news.awaitingApproval[0].reason, 'bulk')

  const robot = await withInbound(m, incoming({ uid: 44, from: [{ address: 'no-reply@bank.example.test' }], subject: '回单' }))
  assert.equal(m.smtp.sent.length, 0, 'a do-not-reply sender is not answered')
  assert.equal(robot.awaitingApproval[0].reason, 'bulk')
})

test('recent emails list both directions, and deleting a record removes only the record', async () => {
  const m = makeEngine({ composer: fakeComposer({ body: '收到。' }) })
  await m.engine.updateSettings({ replyMode: 'review' })
  await aliceRule(m)
  await withInbound(m, incoming({ uid: 51 }))

  const list = m.engine.listMessages({ limit: 20 })
  assert.equal(list.messages.length, 2, JSON.stringify(list.messages.map(x => x.direction)))
  assert.deepEqual(list.messages.map(x => x.direction).sort(), ['in', 'out'], 'both directions are listed')
  assert.equal(list.total, 2, 'the total counts matches before paging')
  assert.equal(list.hasMore, false)

  const inbound = list.messages.find(x => x.direction === 'in')
  const removed = await m.engine.deleteMessage({ id: inbound.id })
  assert.equal(removed.deleted, true)
  assert.equal(m.engine.listMessages({ limit: 20 }).messages.length, 1)
  assert.equal(m.engine.listTasks({}).length, 0, 'the task is gone too')
})

test('draft-first writes the reply but keeps it in the inbox for a human to send', async () => {
  const m = makeEngine({ composer: fakeComposer({ body: '草稿内容，等你确认。' }) })
  await m.engine.updateSettings({ replyMode: 'review', draftFirst: true })
  await aliceRule(m)
  const out = await withInbound(m, incoming({ uid: 61 }))

  assert.equal(m.smtp.sent.length, 0, 'nothing was sent')
  assert.equal(out.drafted.length, 1)
  const full = await m.engine.readTask({ taskId: out.drafted[0].id })
  assert.equal(full.draft, '草稿内容，等你确认。')
  assert.equal(full.status, 'drafted')
})

test('the panel can tell when the inbox was last checked', async () => {
  const m = makeEngine()
  assert.equal(m.engine.inboxCheckedAt('test'), null)
  await m.engine.syncInbox({ accountId: 'test' })
  const at = m.engine.inboxCheckedAt('test')
  assert.match(at, /^\d{4}-\d{2}-\d{2}T/)
})

test('a trusted sender replying into a thread is an instruction, not an outreach reply', async () => {
  const m = makeEngine({ composer: fakeComposer({ body: '好的，我记下了。' }) })
  // Alice is one of yours, so her reply is an instruction rather than an
  // outreach reply the campaign machinery would try to thread.
  await m.engine.updateSettings({ replyMode: 'review', trustedSenders: ['alice@example.test'] })
  await aliceRule(m)
  const c = await m.engine.createCampaign({ accountId: 'test', name: 'T', subject: 'hi', body: 'hi' })
  await m.engine.addRecipients({ campaignId: c.id, recipients: [{ email: 'alice@example.test' }] })
  const ticket = await m.engine.buildApprovalTicket({ campaignId: c.id })
  await m.engine.recordApproval({ campaignId: c.id, digest: ticket.digest, approved: true })
  await m.engine.run({ campaignId: c.id })
  const sent = m.smtp.sent[0]

  await m.engine.syncInbox({ accountId: 'test' })
  m.inbox.messages.push(incoming({
    uid: 71, from: [{ address: 'alice@example.test', name: 'Alice' }], messageId: '<own@x>',
    inReplyTo: sent.messageId, references: [sent.messageId], subject: 'Re: hi',
  }))
  const out = await m.engine.syncInbox({ accountId: 'test' })

  const jobs = await m.engine.listReplyJobs({})
  assert.equal(jobs.length, 0, 'not filed as an outreach reply')
  assert.equal(out.tasks.length, 1, 'filed as a task')
  assert.equal(out.autoReplied.length, 1, 'the assistant answered it per its own mode')
  assert.deepEqual(m.smtp.sent[1].to, ['alice@example.test'])
})

test('recent messages can be searched, filtered by direction and paged without losing rows', async () => {
  const m = makeEngine({ composer: fakeComposer({ body: '收到。' }) })
  await m.engine.updateSettings({ replyMode: 'review' })
  // One broad instruction covers all four, so each letter gets a reply.
  await m.engine.saveRule({ subjectContains: 'Question', instruction: '应下来' })
  // Four inbound letters, each from a distinct sender, one second apart.
  for (const [index, address] of ['alice@example.test', 'bob@example.test', 'carol@example.test', 'dave@example.test'].entries()) {
    await withInbound(m, incoming({
      uid: 60 + index,
      messageId: `<note-${index}@example.test>`,
      from: [{ address, name: address.split('@')[0] }],
      subject: `Question ${index}`,
      text: 'Could you answer this?',
    }))
    m.advance(1000)
  }

  const all = m.engine.listMessages({ limit: 200 })
  assert.equal(all.total, 8, 'four in, four out')
  assert.equal(all.hasMore, false)

  // Search is case-insensitive and covers address, name and subject.
  assert.equal(m.engine.listMessages({ query: 'BOB' }).total, 2, 'bob in and the reply to bob')
  assert.equal(m.engine.listMessages({ query: 'question 2' }).total, 2)
  assert.equal(m.engine.listMessages({ query: 'nobody' }).total, 0)

  // Direction filtering composes with the search.
  assert.equal(m.engine.listMessages({ query: 'carol', direction: 'out' }).total, 1)
  assert.equal(m.engine.listMessages({ direction: 'in' }).total, 4)

  // Paging walks the whole log exactly once: no row skipped, none repeated.
  const seen = []
  let cursor = null
  let guard = 0
  for (;;) {
    const page = m.engine.listMessages({
      limit: 3,
      ...(cursor === null ? {} : { before: cursor.at, beforeId: cursor.id }),
    })
    seen.push(...page.messages.map(x => x.id))
    if (!page.hasMore) break
    cursor = page.nextBefore
    assert.ok(++guard < 10, 'paging terminates')
  }
  assert.equal(seen.length, 8)
  assert.equal(new Set(seen).size, 8, 'no record appears on two pages')
  assert.equal(seen[0], all.messages[0].id, 'the first page starts at the newest record')

  assert.throws(() => m.engine.listMessages({ direction: 'sideways' }), /direction must be in or out/)
})

test('new mail is counted for the sidebar dot instead of being pushed into a chat', async () => {
  const m = makeEngine()
  // Nothing arrives, so the dot has nothing to say.
  assert.deepEqual(m.engine.unreadTasks({}), { count: 0, byAccount: { test: 0 } })
  // The old chat nudge is gone for good: a letter must never become a turn.
  assert.equal('notifyChat' in m.engine.assistantFor('test'), false)

  await withInbound(m, incoming({ uid: 21, subject: '第一封', text: '在吗' }))
  const first = m.engine.unreadTasks({})
  assert.equal(first.count, 1)
  assert.equal(first.byAccount.test, 1)

  // The watermark is only moved by looking: a second letter counts on top.
  await m.inbox.messages.push(incoming({ uid: 22, subject: '第二封', text: '再问一句' }))
  await m.engine.syncInbox({ accountId: 'test' })
  assert.equal(m.engine.unreadTasks({}).count, 2)

  // Opening the inbox clears it, and mail that already existed is not recounted.
  await m.engine.markTasksSeen({})
  assert.equal(m.engine.unreadTasks({}).count, 0)
  assert.equal(m.engine.unreadTasks({}).byAccount.test, 0)

  // A message the user deliberately set aside no longer asks to be looked at.
  const task = m.engine.listTasks({})[0]
  await m.engine.setTaskStatus({ taskId: task.id, status: 'ignored' })
  assert.equal(m.engine.unreadTasks({}).count, 0)
})

test('marking mail seen is idempotent and does not rewrite the store on every render', async () => {
  const m = makeEngine()
  await withInbound(m, incoming({ uid: 31, text: '一封' }))
  const seen = await m.engine.markTasksSeen({})
  assert.equal(seen.count, 0)
  const stamp = m.store.state.tasksSeenAt.test
  // A second call inside the quiet period keeps the same watermark, so a
  // re-rendering panel cannot keep pushing it forward forever.
  await m.engine.markTasksSeen({})
  assert.equal(m.store.state.tasksSeenAt.test, stamp)
})

test('review mode sends only what you already authorised, and waits otherwise', async () => {
  const composer = fakeComposer({ body: '好的，我按你说的办。' })
  const m = makeEngine({ composer })
  // Dotmail's auto-review: an instruction of yours covering this kind of mail
  // lets it send; anything else still needs a click.
  await m.engine.updateSettings({ replyMode: 'review' })
  await m.engine.saveRule({
    subjectContains: '预订', instruction: '这类信先应下来，再转告主人确认时间。',
  })

  const covered = await withInbound(m, incoming({ uid: 71, subject: 'Re: 预订周五', text: '帮我订周五两位' }))
  assert.equal(covered.autoReplied.length, 1, JSON.stringify(covered))
  assert.equal(m.smtp.sent.length, 1, 'an instruction that covers this letter allows the send')

  const stranger = await withInbound(m, incoming({ uid: 72, from: [{ address: 'stranger@example.test' }], subject: '在吗', text: '随便问问' }))
  assert.equal(m.smtp.sent.length, 1, 'nothing more leaves without an authorising instruction')
  assert.equal(stranger.awaitingApproval.length, 1)
  assert.equal(stranger.awaitingApproval[0].reason, 'needs_authority')
  const waiting = m.engine.listTasks({}).find(t => t.from === 'stranger@example.test')
  assert.equal(waiting.status, 'new', 'the letter is still there for you to answer')
  assert.equal(waiting.waitingReason, 'needs_authority', 'and it says why it waited')
})

test('the retired "answer everyone" value cannot be set, and lands on the mode that needs a rule', async () => {
  const m = makeEngine({ composer: fakeComposer({ body: '在的。' }) })
  // A state file written by 0.5.2 may still say `auto`. Reading it must not
  // silently keep answering strangers: it becomes `review`, which waits for a
  // covering instruction, and nothing goes out for this letter.
  m.store.state.settings = { ...m.store.state.settings, replyMode: 'auto' }
  assert.equal(m.engine.settings.replyMode, 'review')
  const out = await withInbound(m, incoming({ uid: 73, from: [{ address: 'stranger@example.test' }], subject: '在吗' }))
  assert.equal(out.autoReplied.length, 0, JSON.stringify(out))
  assert.equal(m.smtp.sent.length, 0)
  assert.equal(out.awaitingApproval[0].reason, 'needs_authority')
  // And it cannot be set again from the panel or a tool.
  await assert.rejects(() => m.engine.updateSettings({ replyMode: 'auto' }), /replyMode/)
})

test('replyMode accepts the two values and rejects anything else', async () => {
  const m = makeEngine()
  assert.equal(m.engine.settings.replyMode, 'manual')
  await m.engine.updateSettings({ replyMode: 'review' })
  assert.equal(m.engine.settings.replyMode, 'review')
  await assert.rejects(() => m.engine.updateSettings({ replyMode: 'always' }), /replyMode/)
  // The per-mailbox override stores the same values.
  await m.engine.updateAssistantSettings('test', { replyMode: 'review' })
  assert.equal(m.engine.assistantFor('test').replyMode, 'review')
  await assert.rejects(() => m.engine.updateAssistantSettings('test', { replyMode: 'nope' }), /replyMode/)
})
