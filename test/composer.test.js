import test from 'node:test'
import assert from 'node:assert/strict'
import { createComposer } from '../src/assistant.js'

/**
 * The real composer, against a fake `llm` service. These tests pin the request
 * shape DSH actually accepts: `messages[].content` must be a block array, and
 * unknown call controls must not be smuggled into the request.
 */

function fakeLlm(events = [{ type: 'text-delta', text: '好的，我记下了。' }, { type: 'finish', reason: { kind: 'stop' } }]) {
  const calls = []
  return {
    calls,
    stream(options) {
      calls.push(options)
      return (async function* emit() {
        for (const event of events) yield event
      })()
    },
  }
}

const selection = () => ({ provider: 'test-provider', model: 'test-model' })

function task(overrides = {}) {
  return {
    from: 'alice@example.test',
    fromName: 'Alice',
    subject: '预订周五',
    text: '帮我订周五两位',
    attachments: [],
    ...overrides,
  }
}

const settings = { assistantName: 'Dot', selfIntro: '我是 Dot。', replyMode: 'review' }
const account = { email: 'owner@example.test' }

test('the request satisfies the DSH message shape', async () => {
  const llm = fakeLlm()
  const composer = createComposer({ llm, selection })
  const out = await composer.compose({ task: task(), settings, account, rule: null })

  assert.equal(out.body, '好的，我记下了。')
  const request = llm.calls[0]
  assert.ok(Array.isArray(request.messages), 'messages is an array')
  assert.ok(Array.isArray(request.messages[0].content), 'content is a block array, not a string')
  assert.equal(request.messages[0].content[0].type, 'text')
  assert.match(request.messages[0].content[0].text, /帮我订周五两位/)
  assert.equal(request.messages[0].role, 'user')
  assert.match(request.system, /Dot/, 'the assistant introduces itself through the system prompt')
  assert.equal(request.provider, 'test-provider')
  assert.equal(request.model, 'test-model')
})

test('no unsupported call controls are sent', async () => {
  const llm = fakeLlm()
  const composer = createComposer({ llm, selection })
  await composer.compose({ task: task(), settings, account, rule: null })

  const request = llm.calls[0]
  for (const key of ['purpose', 'temperature', 'topP', 'top_p']) {
    assert.equal(request[key], undefined, `${key} must not be sent`)
  }
  assert.equal(typeof request.maxTokens, 'number')
})

test('a long-term instruction steers the model without becoming the reply', async () => {
  const llm = fakeLlm()
  const composer = createComposer({ llm, selection })
  const rule = { replyBody: '先应下来，再跟主人确认时间。' }
  const out = await composer.compose({ task: task(), settings, account, rule })

  assert.equal(out.body, '好的，我记下了。', 'the reply is exactly what the model wrote')
  assert.match(llm.calls[0].messages[0].content[0].text, /先应下来，再跟主人确认时间/)
})

test('without a model nothing is invented', async () => {
  const composer = createComposer({ llm: fakeLlm(), selection: () => null })
  await assert.rejects(
    () => composer.compose({ task: task(), settings, account, rule: null }),
    (error) => error.code === 'NO_MODEL',
  )
})

test('a model failure surfaces as COMPOSE_FAILED with the real detail', async () => {
  const llm = fakeLlm([
    { type: 'text-delta', text: '半句' },
    { type: 'finish', reason: { kind: 'error', failure: { message: 'upstream 401' } } },
  ])
  const composer = createComposer({ llm, selection })
  await assert.rejects(
    () => composer.compose({ task: task(), settings, account, rule: null }),
    (error) => error.code === 'COMPOSE_FAILED' && /upstream 401/.test(error.message),
  )
})

test('an empty model reply never becomes an email', async () => {
  const llm = fakeLlm([{ type: 'text-delta', text: '   ' }, { type: 'finish', reason: { kind: 'stop' } }])
  const composer = createComposer({ llm, selection })
  await assert.rejects(
    () => composer.compose({ task: task(), settings, account, rule: null }),
    (error) => error.code === 'COMPOSE_FAILED',
  )
})
