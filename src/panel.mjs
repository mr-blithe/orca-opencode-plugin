import { clockLabel, fullTime, plot, clearCharts } from './charts.mjs'
import { createFeed, historyModels, price, sessionView, speed } from './panel-model.mjs'

const FOLLOW_LATEST = 'latest'
const PREVIEW_ROWS = 5
const emptyStates = {
  loading: ['Loading metrics…', ''],
  empty: ['No OpenCode sessions', 'Start an OpenCode chat in this workspace to see speed and cost trends.'],
  'no-workspace': ['No workspace selected', 'Open a workspace to see its OpenCode sessions.'],
  remote: ['Remote workspace', 'Only local OpenCode sessions are available.'],
  unavailable: ['OpenCode data unavailable', 'Open a local OpenCode session, then refresh.'],
  error: ['Could not load metrics', 'Check that the OpenCode 2 database is accessible, then refresh.']
}
const statuses = {
  running: 'Working', succeeded: 'Complete', interrupted: 'Interrupted', failed: 'Failed', waiting: 'Waiting'
}
const get = id => document.getElementById(id)
const session = get('session')
const limit = get('limit')
const more = get('more')
const modes = [get('responses'), get('steps')]
const number = new Intl.NumberFormat('en-US')
let data
let view
let choice = null
let expanded = false

function metric(id, value) {
  const el = get(id)
  el.textContent = value
  el.toggleAttribute('data-empty', value === 'N/A')
}

function models() {
  const known = data.modelUsage.length > 0
  get('model-heading').textContent = known ? 'Models used' : 'Selected model'
  get('selected-model').hidden = known
  get('selected-model').textContent = data.model ?? 'N/A'
  get('usage').replaceChildren(...data.modelUsage.map(({ model, calls, subagentCalls }) => {
    const item = document.createElement('li')
    const name = document.createElement('span')
    name.textContent = model
    const count = document.createElement('span')
    count.textContent = number.format(calls) + (calls === 1 ? ' call' : ' calls')
    if (subagentCalls) {
      const detail = document.createElement('small')
      detail.textContent = number.format(subagentCalls) + ' via subagents'
      count.append(detail)
    }
    item.append(name, count)
    return item
  }))
}

function history() {
  const rows = view.samples.slice().reverse()
  const visible = expanded ? rows : rows.slice(0, PREVIEW_ROWS)
  const label = view.mode === 'steps' ? 'model calls' : 'responses'
  get('history-title').textContent = 'Recent ' + label
  document.querySelector('tbody').replaceChildren(...visible.flatMap(row => {
    const tr = document.createElement('tr')
    tr.insertCell().textContent = clockLabel(row)
    tr.cells[0].title = fullTime(row)
    tr.insertCell().textContent = speed(row.rate)
    tr.insertCell().textContent = row.tokens == null ? 'N/A' : number.format(row.tokens)
    tr.insertCell().textContent = price(row.cost, true)
    const names = historyModels(data, row)
    if (!names) return [tr]
    tr.className = 'has-models'
    const modelRow = document.createElement('tr')
    modelRow.className = 'model-row'
    const cell = modelRow.insertCell()
    cell.colSpan = tr.cells.length
    cell.textContent = names
    return [tr, modelRow]
  }))
  more.hidden = rows.length <= PREVIEW_ROWS
  more.textContent = expanded ? 'Show fewer' : 'Show all ' + rows.length + ' ' + label
  more.setAttribute('aria-expanded', String(expanded))
}

function draw() {
  view = sessionView(data, choice, Number(limit.value))
  for (const button of modes) button.setAttribute('aria-pressed', String(button.id === view.mode))
  const { samples, averageRate } = view
  get('waiting').hidden = samples.length > 0
  get('waiting').textContent = view.mode === 'steps'
    ? 'Waiting for the first model call to finish.'
    : 'No completed responses yet. Check Model calls for individual steps.'
  get('charts').hidden = get('history').hidden = !samples.length
  get('baseline').hidden = averageRate == null || samples.length < 2 || !samples.some(row => row.rate != null)
  get('baseline').textContent = (view.liveAverage ? 'Live avg ' : 'Session avg ') + speed(averageRate)
  const hasCosts = samples.every(row => row.cost != null)
  get('range-cost').textContent = hasCosts ? 'Shown ' + price(samples.reduce((sum, row) => sum + row.cost, 0), true) : ''
  history()
  plot(view)
}

function render(snapshot, selected) {
  const ready = snapshot?.state === 'ready'
  document.querySelector('main').hidden = !ready
  get('status').hidden = !ready
  get('empty').hidden = ready
  if (!ready) {
    data = view = null
    clearCharts()
    const [title, description] = emptyStates[snapshot?.state ?? 'loading']
    get('empty-title').textContent = title
    get('empty-description').textContent = description
    return
  }
  if (data?.sessionId !== snapshot.sessionId) {
    choice = null
    expanded = false
  }
  data = snapshot
  const latest = data.sessions[0]
  session.replaceChildren(
    new Option('Latest · ' + latest.label, FOLLOW_LATEST),
    ...data.sessions.map(row => new Option(row.label, row.value))
  )
  session.value = selected ?? FOLLOW_LATEST
  session.title = session.selectedOptions[0].text
  models()
  get('status').textContent = statuses[data.status] ?? 'Waiting'
  get('status').dataset.state = data.status
  draw()
  const count = view.liveAverage ? data.progressCount : data.responseCount
  const unit = view.liveAverage ? 'finished call' : 'response'
  get('count').textContent = number.format(count) + ' ' + unit + (count === 1 ? '' : 's')
  get('speed-label').textContent = view.liveAverage ? 'Latest call' : data.status === 'running' ? 'Current speed' : 'Last speed'
  get('average-label').textContent = view.liveAverage ? 'Live average' : 'Average speed'
  const measured = number.format(data.measuredCount) + ' of ' + number.format(data.responseCount)
  const explanation = view.liveAverage
    ? 'Live average uses total tokens divided by generation time for finished calls in this first response. The session average appears once a response completes.'
    : 'Average speed uses total tokens divided by generation time across ' + measured + ' completed responses with usable timing.'
  get('average-card').title = get('measurement').textContent = explanation
  metric('rate', speed(view.rate))
  metric('average', speed(view.averageRate))
  metric('cost', price(data.cost))
  metric('tokens', view.tokens == null ? 'N/A' : number.format(view.tokens))
}

function changeMode(mode) {
  choice = mode
  expanded = false
  draw()
}

const feed = createFeed((sessionId, signal) => window.orca.plugin.request('metrics.get', { sessionId }, { signal }), render)
get('refresh').addEventListener('click', feed.refresh)
session.addEventListener('change', () => feed.select(session.value === FOLLOW_LATEST ? null : session.value))
for (const button of modes) button.addEventListener('click', () => changeMode(button.id))
limit.addEventListener('change', () => changeMode(choice))
more.addEventListener('click', () => {
  expanded = !expanded
  history()
})

const workspace = window.orca.on('workspace.changed', ({ context }) => feed.workspace(context?.workspaceId ?? null))
const theme = window.orca.on('theme', () => {
  if (view) plot(view)
})
document.addEventListener('visibilitychange', () => {
  if (document.hidden) feed.stop()
  else void feed.refresh()
})
window.addEventListener('pagehide', () => {
  workspace.dispose()
  theme.dispose()
  feed.stop()
  clearCharts()
}, { once: true })
