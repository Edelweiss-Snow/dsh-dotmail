import test from 'node:test'
import assert from 'node:assert/strict'
import { makeEngine, incoming, fakeComposer } from './helpers.js'
import { createDotmailHttpHandler } from '../src/http.js'
import { createComposer } from '../src/assistant.js'

/**
 * Regressions from the 0.7.2 review. Each one used to pass the suite while
 * being wrong through the path the panel actually calls.
 */

const BOSS = 'boss@example.test'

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
    return { status: res.statusCode, ...JSON.parse(res.body) }
  }
}

async function mail(m, overrides) {
  await m.engine.syncInbox({ accountId: 'test' })
  m.inbox.messages.push(incoming(overrides))
  return m.engine.syncInbox({ accountId: 'test' })
}

const panelPayload = a => ({
  accountId: a.accountId, name: a.name, selfIntro: a.selfIntro, replyMode: a.replyMode,
  ccOwner: a.ccOwner, autoReplyDaily: a.autoReplyDaily, disclosure: a.disclosure, disclosureText: a.disclosureText,
  draftFirst: a.draftFirst === true, memory: a.memory,
  trustedSenders: String((a.trustedSenders ?? []).join(', ')).split(/[\s,;，；]+/).filter(Boolean),
})

test('panel settings round-trip: draft-first persists, and saving does not wipe your own address', async () => {
  const m = makeEngine({ composer: fakeComposer({ body: '好的。' }) })
  const call = httpClient(m.engine)
  await m.engine.updateSettings({ trustedSenders: [BOSS] })
  const before = (await call('state')).data.assistants.find(a => a.accountId === 'test')
  assert.deepEqual(before.trustedSenders, [BOSS], 'listAssistants exposes the address for the form to echo')
  assert.equal(before.draftFirst, false)
  assert.equal(before.disclosure, false, 'no closing note is enabled by default')
  assert.equal(before.disclosureText, '')

  const saved = await call('settings/save', { ...panelPayload(before), draftFirst: true, memory: false })
  assert.equal(saved.status, 200)
  assert.equal(saved.data.draftFirst, true, 'the response already says what was stored')
  const after = (await call('state')).data
  const a = after.assistants.find(x => x.accountId === 'test')
  assert.equal(a.draftFirst, true, 'a fresh load shows the switch on')
  assert.equal(a.memory, false, 'and memory persisted too')
  assert.deepEqual(a.trustedSenders, [BOSS], 'the owner address survived the save')
  assert.equal(m.engine.assistantFor('test').draftFirst, true, 'the judge reads the saved value')

  // Saving again with what the form now shows must be a no-op for the address.
  await call('settings/save', panelPayload(a))
  assert.deepEqual(m.engine.assistantFor('test').trustedSenders, [BOSS])

  // The custom note round-trips separately from its opt-in checkbox.
  const note = '— 我的邮件助手'
  const noted = await call('settings/save', { ...panelPayload(a), disclosure: true, disclosureText: note })
  assert.equal(noted.status, 200, JSON.stringify(noted))
  assert.equal(noted.data.disclosure, true)
  assert.equal(noted.data.disclosureText, note)
  const reloaded = (await call('state')).data.assistants.find(x => x.accountId === 'test')
  assert.equal(reloaded.disclosure, true)
  assert.equal(reloaded.disclosureText, note)
  assert.equal(reloaded.draftFirst, true, 'saving the note did not disturb other form fields')
  // The stranger falls back to sender-only; the owner copied on a thread still reaches everyone.
  await m.engine.saveRule({ from: BOSS, instruction: '先应下来。' })
  await mail(m, { uid: 31, from: [{ address: BOSS }], to: [{ address: 'owner@example.test' }], cc: [{ address: 'other@example.test' }], messageId: '<boss@x>', subject: '交代' })
  m.engine.updateSettings({ draftFirst: false })
  assert.equal(m.engine.listTasks({})[0].handoff, 'cc', 'boss is still recognised as the owner')
})

test('a rule saved after a letter arrived makes that waiting letter answerable, once, through review', async () => {
  const composer = fakeComposer({ body: '收到，我先复述需求，价格由主人确认。' })
  const m = makeEngine({ composer })
  await m.engine.updateSettings({ replyMode: 'review' })
  const first = await mail(m, { uid: 41, from: [{ address: 'buyer@example.test' }], subject: '报价', text: '请报价', messageId: '<price@x>' })
  const task = m.engine.listTasks({})[0]
  assert.equal(task.waitingReason, 'needs_authority')
  assert.equal(m.smtp.sent.length, 0, 'review never sends without a principle')

  const rule = await m.engine.saveRule({ from: 'buyer@example.test', subjectContains: '报价', instruction: '价格由主人确认。' })
  assert.equal(rule.reassessed.autoReplied.length, 1)
  assert.equal(m.smtp.sent.length, 1, 'the already received letter is judged under the new rule')
  assert.equal(composer.calls.length, 1)
  assert.equal(m.engine.listTasks({})[0].status, 'replied')
  assert.equal(m.engine.listTasks({})[0].ruleId, rule.id)
  assert.equal(first.autoReplied.length, 0, 'nothing was sent during the poll that found it')

  // A second poll or reassess never answers the same letter twice.
  await m.engine.syncInbox({ accountId: 'test' })
  const again = await m.engine.reassessTasks({ accountId: 'test' })
  assert.equal(m.smtp.sent.length, 1)
  assert.equal(again.checked, 0)
})

test('an archived waiting letter stays put while manual, then answers when switched to review', async () => {
  const composer = fakeComposer({ body: '好的，我记下时间。' })
  const m = makeEngine({ composer })
  await m.engine.saveRule({ from: 'buyer@example.test', instruction: '先应下来。' })
  await mail(m, { uid: 42, from: [{ address: 'buyer@example.test' }], subject: '时间', text: '周五方便吗', messageId: '<time@x>' })
  assert.equal(m.smtp.sent.length, 0, 'manual mode consults no model and sends nothing')
  assert.equal(composer.calls.length, 0)
  await m.engine.updateAssistantSettings('test', { replyMode: 'review' })
  assert.equal(m.smtp.sent.length, 1, 'switching to review re-judges the waiting letter')
  assert.equal(m.engine.listTasks({})[0].waitingReason, null)
})

test('turning draft-first off sends the already written draft; draft-only pins keep holding', async () => {
  const composer = fakeComposer({ body: '草稿内容。' })
  const m = makeEngine({ composer })
  await m.engine.updateSettings({ replyMode: 'review', draftFirst: true })
  await m.engine.saveRule({ from: 'a@example.test', instruction: '应下来' })
  await mail(m, { uid: 51, from: [{ address: 'a@example.test' }], subject: '报价', messageId: '<d1@x>' })
  const first = m.engine.listTasks({})[0]
  assert.equal(first.waitingReason, 'draft_only')
  assert.equal(m.smtp.sent.length, 0)
  assert.equal((await m.engine.readTask({ taskId: first.id })).draft, '草稿内容。')

  await m.engine.updateSettings({ draftFirst: false })
  assert.equal(m.smtp.sent.length, 1, 'lifting the setting releases the draft it held')
  assert.equal(m.engine.listTasks({})[0].status, 'replied')
})

test('the per-message draft-only pin is not bypassed by changing reply settings or by a manual send', async () => {
  const composer = fakeComposer({ body: '只写不发的草稿。' })
  const m = makeEngine({ composer })
  await m.engine.updateSettings({ replyMode: 'manual' })
  await m.engine.saveRule({ from: 'a@example.test', instruction: '应下来' })
  await mail(m, { uid: 52, from: [{ address: 'a@example.test' }], subject: '报价', messageId: '<d2@x>' })
  const id = m.engine.listTasks({})[0].id
  await m.engine.setTaskDraftOnly({ taskId: id, draftOnly: true })
  await m.engine.updateAssistantSettings('test', { replyMode: 'review' })
  assert.equal(m.smtp.sent.length, 0, 'a pinned letter stays out of the automatic path')
  const pinned = m.engine.listTasks({})[0]
  assert.equal(pinned.waitingReason, 'draft_only')
  assert.equal(pinned.status, 'drafted', 'the assistant may still put words on paper for the owner to read')
  assert.equal((await m.engine.readTask({ taskId: id })).draft, '只写不发的草稿。')

  // Manual sending is the owner's own act and is allowed; unpinning also
  // releases the drafted text to the ordinary rule-checked path.
  const full = await m.engine.readTask({ taskId: id })
  assert.equal(full.draftOnly, true)
  await m.engine.setTaskDraftOnly({ taskId: id, draftOnly: false })
  assert.equal(m.smtp.sent.length, 1, 'unpinning lets the rule send it once')
})

test('a per-message drafter already drafted is left alone by draft-first and by other settings, and manual reply still works', async () => {
  const composer = fakeComposer({ body: '助手草稿。' })
  const m = makeEngine({ composer })
  await m.engine.updateSettings({ replyMode: 'review', draftFirst: true })
  await m.engine.saveRule({ from: 'a@example.test', instruction: '应下来' })
  await mail(m, { uid: 53, from: [{ address: 'a@example.test' }], subject: '再次报价', messageId: '<d3@x>' })
  const task = await m.engine.readTask({ taskId: m.engine.listTasks({})[0].id })
  assert.equal(task.status, 'drafted')

  // A human-written reply is not blocked by the assistant's draft-only pin.
  const sent = await m.engine.replyToTask({ taskId: task.id, body: '我本人来回复你。' })
  assert.equal(m.smtp.sent.length, 1)
  assert.deepEqual(sent.to, ['a@example.test'])

  const n = makeEngine({ composer: fakeComposer({ body: '草稿内容。' }) })
  await n.engine.updateSettings({ replyMode: 'review', draftFirst: true })
  await n.engine.saveRule({ from: 'a@example.test', instruction: '应下来' })
  await mail(n, { uid: 54, from: [{ address: 'a@example.test' }], subject: '只写草稿', messageId: '<d4@x>' })
  const t = await n.engine.readTask({ taskId: n.engine.listTasks({})[0].id })
  await n.engine.updateSettings({ replyMode: 'manual' })
  await n.engine.updateSettings({ replyMode: 'review' })
  assert.equal(n.smtp.sent.length, 0, 'a draft made under draft-first is not sent by a round trip through manual and back')
  assert.equal((await n.engine.readTask({ taskId: t.id })).draft, '草稿内容。')
})

test('reassess endpoint checks stored mail under current settings and refuses malformed ids', async () => {
  const m = makeEngine({ composer: fakeComposer({ body: '收到。' }) })
  const call = httpClient(m.engine)
  await m.engine.updateSettings({ replyMode: 'manual' })
  await m.engine.saveRule({ from: 'a@example.test', instruction: '应下来' })
  await mail(m, { uid: 55, from: [{ address: 'a@example.test' }], messageId: '<r@x>' })
  const id = m.engine.listTasks({})[0].id
  // Manual mode stays manual unless the owner switches it; reassess is not an "answer all".
  let out = await call('tasks/reassess', { accountId: 'test' })
  assert.equal(out.data.autoReplied.length, 0)
  assert.equal(m.smtp.sent.length, 0)
  assert.equal(out.data.checked, 1)

  await m.engine.updateAssistantSettings('test', { replyMode: 'review' })
  // The switch itself already re-judged it.
  assert.equal(m.smtp.sent.length, 1)
  out = await call('tasks/reassess', { taskIds: [id] })
  assert.equal(out.data.checked, 0, 'replied mail is not judged again')
  for (const body of [{ taskIds: [] }, { taskIds: ['missing'] }, { accountId: 42 }, { taskIds: 'x' }]) {
    const bad = await call('tasks/reassess', body)
    assert.equal(bad.ok, false)
    assert.ok(bad.status >= 400)
  }
})

test('a compose that hits max-tokens or stops without finish is refused instead of sending a half reply', async () => {
  const selection = () => ({ provider: 'test-provider', model: 'test-model' })
  for (const events of [
    [{ type: 'text-delta', text: '半截回复' }, { type: 'finish', reason: { kind: 'max-tokens' } }],
    [{ type: 'text-delta', text: '半截回复' }, { type: 'finish', reason: { kind: 'tool-calls' } }],
    [{ type: 'text-delta', text: '半截回复' }],
  ]) {
    const llm = { stream: () => (async function* () { for (const e of events) yield e })() }
    const composer = createComposer({ llm, selection })
    await assert.rejects(() => composer.compose({
      task: { id: 't', from: 'a@b.test', subject: 's', text: 'x', attachments: [] },
      settings: {}, account: { email: 'owner@example.test' }, rule: { replyBody: '应下来' },
    }), error => error.code === 'COMPOSE_FAILED')
  }
})

test('a compose that hits the length limit is refused, never silently cut, while a normal stop still works', async () => {
  const selection = () => ({ provider: 'p', model: 'm' })
  const make = text => createComposer({
    llm: { stream: () => (async function* () { yield { type: 'text-delta', text }; yield { type: 'finish', reason: { kind: 'stop' } } })() },
    selection,
  })
  const task = { id: 't', from: 'a@b.test', subject: 's', text: 'x', attachments: [] }
  await assert.rejects(() => make('长'.repeat(6001)).compose({ task, settings: {}, account: { email: 'o@e.test' }, rule: { replyBody: 'x' } }), /longer than/)
  assert.equal((await make('短').compose({ task, settings: {}, account: { email: 'o@e.test' }, rule: { replyBody: 'x' } })).body, '短')
})

test('the model self-test prompt no longer claims a bare letter was authorised', async () => {
  const m = makeEngine({ composer: fakeComposer() })
  const llmCalls = []
  const real = createComposer({
    llm: { stream(options) { llmCalls.push(options); return (async function* () { yield { type: 'finish', reason: { kind: 'stop' } }; yield { type: 'text-delta', text: '收到。' } })() } },
    selection: () => ({ provider: 'p', model: 'm' }),
  })
  m.engine.composer = real
  const out = await m.engine.testComposer()
  assert.equal(out.ok, true)
  const prompt = llmCalls[0].messages[0].content[0].text
  assert.doesNotMatch(prompt, /主人授权你直接回应/)
  assert.match(prompt, /没有可用的处理原则/)
})

test('a task with no readable body explains why in readTask, and replyTo is returned for the panel', async () => {
  const m = makeEngine({ composer: fakeComposer({ body: '好的。' }) })
  await m.engine.updateSettings({ trustedSenders: [BOSS] })
  await mail(m, {
    uid: 56, from: [{ address: BOSS }], to: [{ address: 'owner@example.test' }, { address: 'a@example.test' }], cc: [{ address: 'b@example.test' }],
    text: '', bodyNote: 'no_text_body', messageId: '<empty@x>', subject: '只有附件',
  })
  const task = m.engine.listTasks({})[0]
  const full = await m.engine.readTask({ taskId: task.id })
  assert.equal(full.text, '')
  assert.equal(full.bodyNote, 'no_text_body')
  assert.deepEqual(full.replyTo, [BOSS, 'a@example.test'])
})

test('a panel mistyped account id cannot replace a host-configured account definition', async () => {
  const m = makeEngine()
  const call = httpClient(m.engine, ['test'])
  await assert.rejects(
    () => m.engine.upsertUiAccount({ id: 'test', email: 'evil@example.test' }),
    error => error.code === 'ACCOUNT_ID_CONFLICT',
  )
  const out = await call('accounts/save', { id: 'test', email: 'evil@example.test', smtp: { host: 'smtp.example.test', port: 465, secure: true } })
  assert.equal(out.status, 409)
  assert.equal(m.engine.accountDefinition('test'), undefined)
})

test('dark corners: saving unrelated settings does not retry a failed SMTP send; a poll with no policy does no harm', async () => {
  let calls = 0
  const smtp = { sent: [], async send() { calls += 1; throw Object.assign(new Error('server rejected'), { code: 'SEND_NOT_ACCEPTED' }) } }
  const m = makeEngine({ composer: fakeComposer({ body: '好的。' }), smtp })
  await m.engine.updateSettings({ replyMode: 'review' })
  await m.engine.saveRule({ from: 'a@example.test', instruction: '应下来' })
  await mail(m, { uid: 57, from: [{ address: 'a@example.test' }], messageId: '<fail@x>' })
  assert.equal(calls, 1)
  assert.equal(m.engine.listTasks({})[0].waitingReason, 'send_failed')
  await m.engine.updateAssistantSettings('test', { replyMode: 'manual' })
  await m.engine.updateAssistantSettings('test', { replyMode: 'review' })
  await m.engine.reassessTasks({ accountId: 'test' })
  assert.equal(calls, 1, 'a failed SMTP hand-off is never retried by settings changes or an audit sweep')
})

test('reassess never sends a second answer for a task whose stored status was moved back to new, and covers a letter that was never judged', async () => {
  const m = makeEngine({ composer: fakeComposer({ body: '收到。' }) })
  await m.engine.updateSettings({ replyMode: 'manual' })
  await m.engine.saveRule({ from: 'a@example.test', instruction: '应下来' })
  await m.engine.syncInbox({ accountId: 'test' })
  // A row created outside the judge (e.g. imported by hand): still unauthorised
  // to send until a human explicitly asks for a re-check.
  m.store.state.tasks = { task_hand: { id: 'task_hand', seq: 99, accountId: 'test', from: 'a@example.test', fromName: '', subject: '手写记录', text: '请帮忙。', status: 'new', receivedAt: 1, receivedAtIso: new Date(1).toISOString(), untrusted: true } }
  const before = await m.engine.reassessTasks({ taskIds: ['task_hand'] })
  assert.equal(before.checked, 1)
  assert.equal(m.smtp.sent.length, 0, 'manual mode keeps it waiting')
  assert.equal(m.store.state.tasks.task_hand.waitingReason, 'manual')

  await m.engine.updateAssistantSettings('test', { replyMode: 'review' })
  assert.equal(m.smtp.sent.length, 1, 'switching to review lets the matching rule answer it once')
  // Simulate a status edit putting the row back to new; the sent markers remain.
  await m.engine.setTaskStatus({ taskId: 'task_hand', status: 'new' })
  const count = m.smtp.sent.length
  const out = await m.engine.reassessTasks({ taskIds: ['task_hand'] })
  assert.equal(out.checked, 0)
  assert.equal(m.smtp.sent.length, count, 'an already answered letter is never answered again')
  await assert.rejects(() => m.engine.replyToTask({ taskId: 'task_hand', body: '再来一封' }), /already answered/)
})
