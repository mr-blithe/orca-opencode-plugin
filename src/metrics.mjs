import { providerDuration, tokensPerSecond } from './opencode/session-turn.mjs'

const HISTORY_LIMIT = 60

const messagesQuery = `
  SELECT m.type,
    CASE m.type
      WHEN 'idle' THEN json_extract(m.data, '$.outcome')
      WHEN 'assistant' THEN json_extract(m.data, '$.time', '$.tokens.output',
        '$.tokens.reasoning', '$.cost', '$.finish', '$.model.providerID', '$.model.id', '$.model.variant')
    END AS metrics,
    CASE WHEN m.type = 'assistant' THEN json_extract(m.data, '$.error') IS NOT NULL END AS failed,
    CASE WHEN m.type = 'assistant' AND json_extract(m.data, '$.tokens.reasoning') > 0
         AND json_extract(m.data, '$.time.firstToken') IS NOT NULL THEN
      (SELECT sum(utf16_length(json_extract(p.data, '$.text')))
       FROM session_part p WHERE p.message_id = m.id AND p.type = 'reasoning')
    END AS reasoningLength
  FROM session_message m
  JOIN session_v2 s ON s.id = m.session_id
  WHERE m.session_id = ? AND m.type IN ('user', 'synthetic', 'assistant', 'idle')
    AND (s.fork_session_id IS NULL OR m.time_created >= s.time_created)
  ORDER BY m.seq
`

export function modelName(providerID, id, variant) {
  if (!providerID || !id) return null
  return providerID + '/' + id + (variant ? '#' + variant : '')
}

function assistantStep(row) {
  const [time, output, reasoning, cost, finish, providerID, id, variant] = JSON.parse(row.metrics)
  const model = modelName(providerID, id, variant)
  const tokens = Number.isFinite(output) ? output + (reasoning ?? 0) : null
  const durationMs = providerDuration(time ?? {}, tokens, reasoning ?? 0, row.reasoningLength ?? 0)
  return {
    completedAt: time?.completed ?? (tokens == null ? null : time?.streamed),
    durationMs,
    models: model ? [model] : [],
    tokens,
    cost,
    finish,
    failed: row.failed || finish === 'error'
  }
}

function sumKnown(steps, field) {
  let total = 0
  for (const step of steps) {
    if (!Number.isFinite(step[field])) return null
    total += step[field]
  }
  return total
}

function sample({ completedAt, tokens, durationMs, cost, models }) {
  return { completedAt, tokens, rate: tokensPerSecond(tokens, durationMs), cost, models }
}

function measureTurn(steps) {
  return {
    completedAt: steps.at(-1).completedAt,
    models: [...new Set(steps.flatMap(step => step.models))],
    tokens: sumKnown(steps, 'tokens'),
    durationMs: sumKnown(steps, 'durationMs'),
    cost: sumKnown(steps, 'cost')
  }
}

export function readSessionMetrics(db, sessionId, running) {
  db.function('utf16_length', { deterministic: true, directOnly: true }, text => text?.length ?? 0)
  const rows = db.prepare(messagesQuery).all(sessionId)
  const legacy = !rows.some(row => row.type === 'idle')
  const responses = []
  const steps = []
  let current = []
  let hasInput = false
  let measuredCount = 0
  let measuredTokens = 0
  let measuredMs = 0
  let outputTokens = 0

  function finishTurn() {
    if (!Number.isFinite(current.at(-1)?.completedAt) || current.some(step => step.failed)) return
    const turn = measureTurn(current)
    const response = sample(turn)
    responses.push(response)
    if (turn.tokens == null) outputTokens = null
    else if (outputTokens != null) outputTokens += turn.tokens
    if (response.rate !== null) {
      measuredCount++
      measuredTokens += turn.tokens
      measuredMs += turn.durationMs
    }
  }

  for (const row of rows) {
    if (row.type === 'idle') {
      if (row.metrics === 'succeeded') finishTurn()
      current = []
      hasInput = false
    } else if (row.type === 'assistant') {
      const step = assistantStep(row)
      current.push(step)
      if (!step.failed && Number.isFinite(step.completedAt)) steps.push(sample(step))
    } else {
      if (legacy && current.at(-1)?.finish === 'stop') finishTurn()
      if (legacy || !hasInput) current = []
      hasInput = true
    }
  }

  if (legacy && !running && current.at(-1)?.finish === 'stop') finishTurn()
  const progress = running ? current.filter(step => !step.failed && Number.isFinite(step.completedAt)) : []
  const active = progress.length ? sample(measureTurn(progress)) : null
  return {
    averageRate: tokensPerSecond(measuredTokens, measuredMs),
    measuredCount,
    responseCount: responses.length,
    outputTokens,
    progressRate: active?.rate ?? null,
    progressCount: progress.length,
    progressTokens: active ? active.tokens : 0,
    responses: responses.slice(-HISTORY_LIMIT).reverse(),
    steps: steps.slice(-HISTORY_LIMIT).reverse()
  }
}
