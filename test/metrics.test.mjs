import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as sqlite from 'node:sqlite'
import { databasePath, readSnapshot } from '../src/store.mjs'

const Database = sqlite.Database ?? sqlite.DatabaseSync

function session(t) {
  const dir = mkdtempSync(join(tmpdir(), 'opencode-metrics-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const path = join(dir, 'opencode.db')
  const db = new Database(path)
  t.after(() => db.close())
  db.exec(`
    CREATE TABLE session_v2(id TEXT PRIMARY KEY, parent_id TEXT, cost REAL, directory TEXT DEFAULT '/code',
      title TEXT DEFAULT 'Session', time_updated INTEGER DEFAULT 1, time_archived INTEGER,
      time_busy INTEGER, time_idle INTEGER, idle_outcome TEXT, model TEXT,
      fork_session_id TEXT, time_created INTEGER DEFAULT 0);
    CREATE TABLE session_message(id TEXT PRIMARY KEY, session_id TEXT, seq INTEGER, type TEXT, data TEXT, time_created INTEGER DEFAULT 1);
    CREATE TABLE session_part(message_id TEXT, session_id TEXT, type TEXT, data TEXT);
    INSERT INTO session_v2(id,cost) VALUES ('session', 0.01);
  `)
  const insert = db.prepare('INSERT INTO session_message(id,session_id,seq,type,data) VALUES (?, ?, ?, ?, ?)')
  let sequence = 0
  function add(type, data = {}, sessionId = 'session') {
    const id = 'msg_' + ++sequence
    insert.run(id, sessionId, sequence, type, JSON.stringify(data))
    return id
  }
  return { db, add, path }
}

const step = {
  time: { created: 100, firstToken: 1100, streamed: 3100, completed: 11000 },
  tokens: { output: 20, reasoning: 5 },
  cost: 0.006
}

test('counts all calls since idle, excludes tool wait, later calls and other sessions', t => {
  const { db, add, path } = session(t)
  add('user')
  add('assistant', step)
  add('idle')
  add('user')
  const first = add('assistant', step)
  db.prepare('INSERT INTO session_part VALUES (?, ?, ?, ?)').run(
    first, 'session', 'reasoning', JSON.stringify({ text: 'visible reasoning' })
  )
  add('user')
  add('assistant', {
    time: { created: 11200, firstToken: 12000, streamed: 15000, completed: 15100 },
    tokens: { output: 40, reasoning: 0 },
    cost: 0.003
  })
  add('idle', { outcome: 'succeeded' })
  add('user')
  add('assistant', step)
  add('assistant', step, 'other')
  const snap = readSnapshot('/code', null, path)
  const [response] = snap.responses
  assert.equal(snap.responseCount, 1)
  assert.equal(snap.measuredCount, 1)
  assert.equal(snap.averageRate, 13)
  assert.equal(snap.outputTokens, 65)
  assert.equal(response.tokens, 65)
  assert.equal(response.rate, 13)
  assert.equal(response.cost.toFixed(3), '0.009')
  assert.equal(response.completedAt, 15100)
})

test('only lists this workspace and includes descendants exactly once in the session total', t => {
  const { db, add, path } = session(t)
  db.exec(`INSERT INTO session_v2(id,parent_id,cost,directory,time_archived,time_updated) VALUES
    ('child', 'session', 0.08, '/code', NULL, 5),
    ('nested', 'child', 0.05, '/code', NULL, 6),
    ('other', NULL, 8.75, '/code/app', NULL, 7),
    ('archived', NULL, 10, '/code', 1, 8),
    ('new', NULL, 0, '/code', NULL, 9);
    UPDATE session_v2 SET idle_outcome='succeeded',time_idle=11001 WHERE id='session';`)
  for (const id of ['session', 'child', 'nested', 'other', 'archived', 'new']) add('user', {}, id)
  add('assistant', step)
  add('idle', { outcome: 'succeeded' })
  const snap = readSnapshot('/code', 'session', path)
  assert.equal(snap.sessionId, 'session')
  assert.deepEqual(snap.sessions.map(item => item.value), ['new', 'session'])
  assert.equal(snap.cost, 0.14)
  assert.equal(snap.responses[0].rate, 25 / 3)
  assert.equal(readSnapshot('/code', 'other', path).sessionId, 'new')
  assert.equal(readSnapshot('/code', null, path).cost, 0)
  assert.deepEqual(readSnapshot('/another', null, path), { state: 'empty' })
})

test('a running or interrupted turn never contributes a partial rate to previous responses', t => {
  const { db, add, path } = session(t)
  add('user')
  add('assistant', step)
  add('idle', { outcome: 'succeeded' })
  add('user')
  add('assistant', { ...step, finish: 'tool-calls' })
  db.exec("UPDATE session_v2 SET time_busy=12000, time_idle=11001, idle_outcome='succeeded'")
  const running = readSnapshot('/code', null, path)
  assert.equal(running.status, 'running')
  assert.equal(running.progressRate, 25 / 3)
  assert.equal(running.responses.length, 1)
  assert.equal(running.steps.length, 2)
  assert.equal(running.outputTokens, 25)
  assert.equal(running.measuredCount, 1)
  add('idle', { outcome: 'interrupted' })
  db.exec("UPDATE session_v2 SET time_idle=13000, idle_outcome='interrupted'")
  const snap = readSnapshot('/code', null, path)
  assert.equal(snap.status, 'interrupted')
  assert.equal(snap.progressRate, null)
  assert.equal(snap.responses.length, 1)
})

test('the first request of a new turn has no rate until it finishes streaming', t => {
  const { db, add, path } = session(t)
  add('user')
  add('assistant', { ...step, finish: 'stop' })
  add('idle', { outcome: 'succeeded' })
  add('user')
  add('assistant', { time: { created: 12000 } })
  db.exec("UPDATE session_v2 SET time_busy=12000, time_idle=11001")
  const snap = readSnapshot('/code', null, path)
  assert.equal(snap.progressRate, null)
  assert.equal(snap.responses[0].rate, 25 / 3)
})

test('uses OpenCode directory and database overrides and never creates a missing database', () => {
  assert.equal(databasePath({ XDG_DATA_HOME: '/data' }), '/data/opencode/opencode.db')
  assert.equal(databasePath({ XDG_DATA_HOME: '/data', OPENCODE_DB: 'alt.db' }), '/data/opencode/alt.db')
  assert.equal(databasePath({ OPENCODE_DB: '/private/alt.db' }), '/private/alt.db')
  const path = join(tmpdir(), 'opencode-missing-' + process.pid + '.db')
  assert.deepEqual(readSnapshot('/code', null, path), { state: 'unavailable' })
  assert.equal(existsSync(path), false)
})

test('uses the request window for hidden reasoning, buffered tokens and missing first-token times', t => {
  const { path, add } = session(t)
  for (const firstToken of [1100, 3099, undefined]) {
    add('user')
    add('assistant', {
      finish: 'stop',
      time: { ...step.time, firstToken },
      tokens: firstToken === 1100 ? step.tokens : { output: 25, reasoning: 0 }
    })
    assert.equal(readSnapshot('/code', null, path).responses[0].rate, 25 / 3)
  }
})

test('omits the rate when a stream boundary is missing, even if a later step completed', t => {
  const { path, add } = session(t)
  add('user')
  add('assistant', { time: { created: 1 }, tokens: { output: 1 } })
  add('assistant', step)
  add('idle', { outcome: 'succeeded' })
  const snap = readSnapshot('/code', null, path)
  assert.equal(snap.averageRate, null)
  assert.equal(snap.measuredCount, 0)
  assert.equal(snap.responseCount, 1)
  assert.equal(snap.outputTokens, 26)
  const [response] = snap.responses
  assert.equal(response.rate, null)
  assert.equal(response.cost, null)
})

test('weights the session average by provider time and excludes failed, interrupted and active turns', t => {
  const { db, add, path } = session(t)
  const sample = (output, streamed, outcome) => {
    add('user')
    add('assistant', {
      time: { created: 0, firstToken: 1000, streamed, completed: 30000 },
      tokens: { output, reasoning: 0 },
      cost: 0
    })
    if (outcome) add('idle', { outcome })
  }
  sample(200, 2000, 'succeeded')
  sample(300, 4000, 'succeeded')
  sample(400, undefined, 'succeeded')
  sample(500, 3000, 'interrupted')
  add('user')
  add('assistant', { ...step, error: { name: 'failure' } })
  add('idle', { outcome: 'failed' })
  sample(600, 3000)
  db.exec("UPDATE session_v2 SET time_busy=32000, time_idle=31000")
  const snap = readSnapshot('/code', null, path)
  assert.equal(snap.averageRate, 125)
  assert.equal(snap.measuredCount, 2)
  assert.equal(snap.responseCount, 3)
  assert.equal(snap.outputTokens, 900)
  assert.equal(snap.progressRate, 300)
  assert.deepEqual(snap.responses.map(row => row.rate), [null, 100, 200])
  assert.equal(snap.steps[0].tokens, 600)
  assert.equal(snap.steps.some(row => row.tokens === 25), false)
})

test('bounds both chart series without dropping old responses from the session totals', t => {
  const { add, path } = session(t)
  for (let output = 1; output <= 65; output++) {
    add('user')
    add('assistant', {
      tokens: { output, reasoning: 0 },
      time: { created: 0, streamed: 1000, completed: 1000 + output },
      finish: 'stop'
    })
  }
  const snap = readSnapshot('/code', null, path)
  assert.equal(snap.responseCount, 65)
  assert.equal(snap.measuredCount, 65)
  assert.equal(snap.outputTokens, 2145)
  assert.equal(snap.averageRate, 33)
  for (const rows of [snap.steps, snap.responses]) {
    assert.equal(rows.length, 60)
    assert.equal(rows[0].rate, 65)
    assert.equal(rows.at(-1).rate, 6)
    assert.equal(rows.at(-1).cost, null)
  }
})

test('counts reasoning in UTF-16 units and keeps message text out of chart samples', t => {
  const { add, db, path } = session(t)
  add('user')
  const first = add('assistant', step)
  db.prepare('INSERT INTO session_part VALUES (?, ?, ?, ?)').run(
    first, 'session', 'reasoning', JSON.stringify({ text: '📊📊x' })
  )
  add('idle', { outcome: 'succeeded' })
  const snap = readSnapshot('/code', null, path)
  const expected = { completedAt: 11000, tokens: 25, rate: 12.5, cost: 0.006, models: [] }
  assert.deepEqual(snap.steps, [expected])
  assert.deepEqual(snap.responses, [expected])
})

test('active tokens include only finished calls and stay separate from successful response totals', t => {
  const { db, add, path } = session(t)
  add('user')
  add('assistant', { ...step, finish: 'tool-calls' })
  add('assistant', { time: { created: 12000, streamed: 14000 }, tokens: { output: 30 } })
  add('assistant', { time: { created: 14500 }, tokens: { output: 24 } })
  db.exec('UPDATE session_v2 SET time_busy=100')
  const active = readSnapshot('/code', null, path)
  assert.equal(active.progressTokens, 55)
  assert.equal(active.progressCount, 2)
  assert.equal(active.progressRate, 11)
  assert.equal(active.averageRate, null)
  assert.equal(active.outputTokens, 0)
  assert.equal(active.steps.length, 2)
})

test('missing token counts are unavailable, never reported as zero generated tokens', t => {
  const { add, path } = session(t)
  add('user')
  add('assistant', { time: step.time, cost: 0 })
  add('idle', { outcome: 'succeeded' })
  assert.equal(readSnapshot('/code', null, path).outputTokens, null)
})

test('stream end can precede token accounting without erasing the live average or charting a pending call', t => {
  const { db, add, path } = session(t)
  add('user')
  add('assistant', step)
  add('assistant', { time: { created: 12000, streamed: 14000 } })
  db.exec('UPDATE session_v2 SET time_busy=100')
  const snap = readSnapshot('/code', null, path)
  assert.equal(snap.progressCount, 1)
  assert.equal(snap.progressRate, 25 / 3)
  assert.equal(snap.progressTokens, 25)
  assert.equal(snap.steps.length, 1)
})

test('uses call records, not the selected model, and keeps providers, variants and mixed responses distinct', t => {
  const { db, add, path } = session(t)
  db.exec(`UPDATE session_v2 SET model='{"id":"selected-later","providerID":"unused"}'`)
  const model = { providerID: 'one', id: 'org/fast', variant: 'high' }
  add('user')
  add('assistant', { ...step, model })
  add('assistant', { ...step, model: { ...model, providerID: 'two' } })
  add('assistant', { ...step, model })
  add('idle', { outcome: 'succeeded' })
  add('user')
  add('assistant', { time: { created: 13000 }, model: { ...model, variant: 'low' } })
  const snap = readSnapshot('/code', null, path)
  assert.deepEqual(snap.responses[0].models, ['one/org/fast#high', 'two/org/fast#high'])
  assert.deepEqual(snap.steps[1].models, ['two/org/fast#high'])
  assert.deepEqual(snap.modelUsage, [
    { model: 'one/org/fast#high', calls: 2, subagentCalls: 0 },
    { model: 'one/org/fast#low', calls: 1, subagentCalls: 0 },
    { model: 'two/org/fast#high', calls: 1, subagentCalls: 0 }
  ])
  assert.equal(snap.model, 'selected-later')
})

test('counts model use beyond the chart window, including nested subagents but excluding unrelated and copied calls', t => {
  const { db, add, path } = session(t)
  db.exec(`INSERT INTO session_v2(id,parent_id,cost) VALUES
    ('child','session',0.02), ('nested','child',0.03), ('other',NULL,0.9);
    UPDATE session_v2 SET fork_session_id='prior', time_created=1 WHERE id='session'`)
  const call = id => ({ ...step, model: { providerID: 'provider', id } })
  add('user')
  const copied = add('assistant', call('from-parent'))
  db.prepare('UPDATE session_message SET time_created=0 WHERE id=?').run(copied)
  add('assistant', call('start'))
  for (let i = 0; i < 60; i++) add('assistant', call('main'))
  add('assistant', call('main'), 'child')
  add('assistant', call('helper'), 'nested')
  add('assistant', call('elsewhere'), 'other')
  const snap = readSnapshot('/code', null, path)
  assert.deepEqual(snap.modelUsage, [
    { model: 'provider/main', calls: 61, subagentCalls: 1 },
    { model: 'provider/helper', calls: 1, subagentCalls: 1 },
    { model: 'provider/start', calls: 1, subagentCalls: 0 }
  ])
  assert.equal(snap.cost, 0.06)
  assert.equal(snap.steps.length, 60)
  assert.deepEqual(snap.steps[0].models, ['provider/main'])
})
