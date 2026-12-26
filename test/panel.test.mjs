import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sessionView, price, speed, createFeed, historyModels } from '../src/panel-model.mjs'

const response = { rate: 123.456, completedAt: 3000, tokens: 150, cost: 0.00789 }
const session = {
  state: 'ready', sessionId: 'current', status: 'succeeded', cost: 0.45789, progressRate: null,
  responseCount: 3, averageRate: 199.01, measuredCount: 2, outputTokens: 400,
  responses: [response, { ...response, rate: null, completedAt: 2000 }, { ...response, rate: 160, completedAt: 1000 }],
  steps: [{ ...response, rate: 400 }, { ...response, rate: 250, completedAt: 2400 }]
}

test('charts read oldest to newest, keeping gaps, zero cost and full-session metrics across ranges', () => {
  const view = sessionView(session, null, 2)
  assert.equal(view.mode, 'responses')
  assert.deepEqual(view.samples.map(row => row.rate), [null, 123.456])
  assert.equal(speed(view.rate), '123.5')
  assert.equal(speed(view.averageRate), '199.0')
  assert.equal(price(session.cost), '$0.46')
  assert.equal(price(view.samples.at(-1).cost, true), '$0.0079')
  assert.equal(price(0), '$0.00')
  assert.equal(price(0.000001), '<$0.0001')
  assert.equal(price(null), 'N/A')
  assert.equal(session.responses[0], response)
})

test('a long first turn defaults to calls, respects manual choice and never reuses earlier speed', () => {
  const running = { ...session, status: 'running', responses: [response] }
  const view = sessionView(running, null, 30)
  assert.equal(view.mode, 'steps')
  assert.deepEqual(view.samples.map(row => row.rate), [250, 400])
  assert.equal(speed(view.rate), 'N/A')
  const manual = sessionView({ ...running, progressRate: 215 }, 'responses', 30)
  assert.equal(manual.rate, 215)
  assert.deepEqual(manual.samples, [response])
  assert.equal(sessionView({ ...session, status: 'failed' }, null, 30).rate, null)
})

function harness(t) {
  const requests = []
  const renders = []
  const feed = createFeed((sessionId, signal) => new Promise(resolve => {
    requests.push({ sessionId, signal, resolve })
  }), (data, selection) => renders.push({ data, selection }))
  t.after(feed.stop)
  return { requests, renders, feed }
}

test('selection survives reloads but a workspace change immediately clears the old session and blocks late results', async t => {
  const { feed, requests, renders } = harness(t)
  const first = feed.workspace('a')
  requests[0].resolve(session)
  await first
  const pin = feed.select('earlier')
  requests[1].resolve({ ...session, sessionId: 'earlier' })
  await pin
  const reload = feed.refresh()
  assert.equal(requests[2].sessionId, 'earlier')
  feed.workspace('a')
  assert.equal(requests.length, 3)
  const next = feed.workspace('b')
  assert.equal(renders.at(-1).data, null)
  assert.equal(requests[2].signal.aborted, true)
  assert.equal(requests[3].sessionId, null)
  requests[3].resolve({ state: 'empty' })
  await next
  requests[2].resolve(session)
  await reload
  assert.deepEqual(renders.at(-1), { data: { state: 'empty' }, selection: null })
})

test('an archived selection returns to latest, unchanged polls skip repaint, and stop aborts in-flight work', async t => {
  const { feed, requests, renders } = harness(t)
  const first = feed.select('archived')
  requests[0].resolve(session)
  await first
  assert.equal(renders.at(-1).selection, null)
  const count = renders.length
  const second = feed.refresh()
  assert.equal(requests[1].sessionId, null)
  requests[1].resolve(structuredClone(session))
  await second
  assert.equal(renders.length, count)
  const pending = feed.refresh()
  feed.stop()
  assert.equal(requests[2].signal.aborted, true)
  requests[2].resolve({ state: 'empty' })
  await pending
  assert.equal(renders.length, count)
})

test('the first active response shows the latest call alongside the full live average until a response finishes', () => {
  const active = {
    ...session, status: 'running', responses: [], responseCount: 0, measuredCount: 0, outputTokens: 0,
    averageRate: null, progressRate: 235, progressTokens: 1200, progressCount: 2
  }
  const view = sessionView(active, null, 10)
  assert.equal(view.liveAverage, true)
  assert.equal(view.rate, 400)
  assert.equal(view.averageRate, 235)
  assert.equal(view.tokens, 1200)
  const next = sessionView({ ...session, status: 'running', progressRate: 235, progressTokens: 1200 }, null, 10)
  assert.equal(next.liveAverage, false)
  assert.equal(next.rate, 235)
  assert.equal(next.averageRate, 199.01)
  assert.equal(next.tokens, 1600)
})

test('history identifies every model in a mixed response and keeps single-model sessions compact', () => {
  const single = { ...session, modelUsage: [{ model: 'one/basic', calls: 4, subagentCalls: 1 }] }
  const sample = { ...response, models: ['one/basic'] }
  const multiple = { ...single, modelUsage: [...single.modelUsage, { model: 'two/other', calls: 1, subagentCalls: 0 }] }
  assert.equal(historyModels(single, sample), '')
  assert.equal(historyModels(multiple, sample), 'one/basic')
  assert.equal(historyModels(multiple, { ...response, models: ['one/basic', 'two/other'] }), 'one/basic, two/other')
  assert.equal(historyModels(multiple, { ...response, models: [] }), 'Model not recorded')
})

test('successive workspace events without an ID clear private session data and cancel stale requests', async t => {
  const { feed, requests, renders } = harness(t)
  const initial = feed.workspace(null)
  requests[0].resolve(session)
  await initial
  const pending = feed.select('private')
  const next = feed.workspace(null)
  assert.equal(requests[1].signal.aborted, true)
  assert.equal(requests[2].sessionId, null)
  assert.deepEqual(renders.at(-1), { data: null, selection: null })
  requests[1].resolve(session)
  await pending
  assert.equal(renders.at(-1).data, null)
  requests[2].resolve({ state: 'empty' })
  await next
  assert.equal(renders.at(-1).data.state, 'empty')
})
