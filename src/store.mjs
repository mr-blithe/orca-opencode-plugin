import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import * as sqlite from 'node:sqlite'
import { modelName, readSessionMetrics } from './metrics.mjs'

const Database = sqlite.Database ?? sqlite.DatabaseSync
const MAX_SESSIONS = 100
const MAX_TITLE_LENGTH = 160
const SQLITE_CANTOPEN = 14

const sessionsQuery = `
  SELECT id, title, idle_outcome, time_busy > coalesce(time_idle, -1) AS running,
         CASE WHEN json_valid(model) THEN json_extract(model, '$.id') ELSE model END AS model
  FROM session_v2 s
  WHERE directory = ? AND parent_id IS NULL AND time_archived IS NULL
    AND title NOT GLOB 'Orca text generation ????????-????-????-????-????????????'
    AND EXISTS (SELECT 1 FROM session_message WHERE session_id = s.id AND type = 'user')
  ORDER BY time_updated DESC, id DESC LIMIT ?
`

const sessionTotalsQuery = `
  WITH RECURSIVE tree(id, cost) AS (
    SELECT id, cost FROM session_v2 WHERE id = ?
    UNION
    SELECT child.id, child.cost FROM session_v2 child JOIN tree ON child.parent_id = tree.id
  ), usage AS (
    SELECT json_extract(m.data, '$.model.providerID') AS providerID,
           json_extract(m.data, '$.model.id') AS modelID,
           json_extract(m.data, '$.model.variant') AS variant,
           count(*) AS calls, count(s.parent_id) AS subagentCalls
    FROM session_v2 s JOIN session_message m ON m.session_id = s.id
    WHERE s.id IN (SELECT id FROM tree) AND m.type = 'assistant'
      AND (s.fork_session_id IS NULL OR m.time_created >= s.time_created)
    GROUP BY providerID, modelID, variant
  )
  SELECT totals.total, usage.* FROM (SELECT sum(cost) AS total FROM tree) totals
  LEFT JOIN usage ON true
  ORDER BY calls DESC, providerID, modelID, variant
`

export function databasePath(env = process.env) {
  const data = env.XDG_DATA_HOME || join(homedir(), '.local', 'share')
  const file = env.OPENCODE_DB || 'opencode.db'
  return file === ':memory:' ? file : resolve(data, 'opencode', file)
}

export function readSnapshot(directory, sessionId, path = databasePath()) {
  if (path === ':memory:') return { state: 'unavailable' }
  let db
  try {
    db = new Database(path, { readOnly: true })
    db.exec('BEGIN')
    const rows = db.prepare(sessionsQuery).all(directory, MAX_SESSIONS)
    if (!rows.length) return { state: 'empty' }
    const active = rows.find(row => row.id === sessionId) ?? rows[0]
    const metrics = readSessionMetrics(db, active.id, active.running)
    const lastStatus = active.idle_outcome ?? (metrics.responseCount ? 'succeeded' : 'waiting')
    const totals = db.prepare(sessionTotalsQuery).all(active.id)
    const modelUsage = []
    for (const row of totals) {
      const model = modelName(row.providerID, row.modelID, row.variant)
      if (model) modelUsage.push({ model, calls: row.calls, subagentCalls: row.subagentCalls })
    }
    return {
      state: 'ready',
      sessions: rows.map(row => ({ value: row.id, label: row.title.slice(0, MAX_TITLE_LENGTH) })),
      sessionId: active.id,
      model: active.model,
      status: active.running ? 'running' : lastStatus,
      cost: totals[0].total,
      modelUsage,
      ...metrics
    }
  } catch (error) {
    if (error.code !== 'ERR_SQLITE_ERROR') throw error
    if (error.errcode === SQLITE_CANTOPEN) return { state: 'unavailable' }
    console.error('OpenCode metrics unavailable. SQLite error ' + error.errcode)
    return { state: 'error' }
  } finally {
    db?.close()
  }
}
