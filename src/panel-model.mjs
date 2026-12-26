const REFRESH_MS = 3000
const HALF_CENT = 0.005
const SMALLEST_AMOUNT = 0.0001
const currency = { style: 'currency', currency: 'USD' }
const money = new Intl.NumberFormat('en-US', currency)
const detail = new Intl.NumberFormat('en-US', { ...currency, maximumFractionDigits: 4 })

export function price(value, precise = false) {
  if (!Number.isFinite(value)) return 'N/A'
  if (value > 0 && value < SMALLEST_AMOUNT / 2) return '<' + detail.format(SMALLEST_AMOUNT)
  return (precise || (value > 0 && value < HALF_CENT) ? detail : money).format(value)
}

export function speed(rate) {
  return Number.isFinite(rate) ? rate.toFixed(1) : 'N/A'
}

export function historyModels(data, row) {
  if (!row.models.length) return 'Model not recorded'
  if (data.modelUsage.length === 1 && row.models.length === 1 && data.modelUsage[0].model === row.models[0]) return ''
  return row.models.join(', ')
}

export function sessionView(data, choice, limit) {
  const showCalls = data.responses.length < 2 && data.steps.length > data.responses.length
  const mode = choice ?? (showCalls ? 'steps' : 'responses')
  const current = data.status === 'running'
  const latest = data.status === 'succeeded' ? data.responses[0]?.rate : null
  const liveAverage = current && !data.responseCount && data.progressRate != null
  const activeTokens = current ? data.progressTokens : 0
  const tokens = data.outputTokens == null || activeTokens == null ? null : data.outputTokens + activeTokens
  return {
    mode,
    tokens,
    liveAverage,
    rate: liveAverage ? data.steps[0].rate : current ? data.progressRate : latest ?? null,
    averageRate: liveAverage ? data.progressRate : data.averageRate,
    samples: data[mode].slice(0, limit).reverse()
  }
}

export function createFeed(request, render) {
  let timer
  let controller
  let workspaceId
  let selected = null
  let previous

  function stop() {
    clearTimeout(timer)
    controller?.abort()
  }

  async function refresh() {
    stop()
    controller = new AbortController()
    const { signal } = controller
    let data
    try {
      data = await request(selected, signal)
    } catch (error) {
      if (signal.aborted) return
      console.error('OpenCode metrics request failed', error.message)
      data = { state: 'error' }
    }
    if (signal.aborted) return
    if (data.state === 'ready' && data.sessionId !== selected) selected = null
    const signature = JSON.stringify(data)
    if (previous !== signature) {
      render(data, selected)
      previous = signature
    }
    timer = setTimeout(refresh, REFRESH_MS)
  }

  function select(sessionId) {
    selected = sessionId
    previous = undefined
    render(null, selected)
    return refresh()
  }

  function workspace(id) {
    if (id != null && id === workspaceId) return
    workspaceId = id
    return select(null)
  }

  return { workspace, select, refresh, stop }
}
