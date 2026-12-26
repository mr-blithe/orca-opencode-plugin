import { price, speed } from './panel-model.mjs'

const time = new Intl.DateTimeFormat('en-GB', { timeStyle: 'medium' })
const stamp = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'medium' })
const axisNumber = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 4 })
const DENSE_POINTS = 25
const AXIS_WIDTH = 49
const MAX_BAR_WIDTH = 30
const TOOLTIP_PADDING = 9
const TOOLTIP_MARGIN = 8

export function clockLabel(sample) {
  return time.format(sample.completedAt)
}

export function fullTime(sample) {
  return stamp.format(sample.completedAt)
}

function tooltipModel(chart, model) {
  const available = chart.width - 2 * (TOOLTIP_PADDING + TOOLTIP_MARGIN)
  const { ctx } = chart
  ctx.save()
  ctx.font = window.Chart.helpers.toFont(window.Chart.defaults.font).string
  let label = model
  if (ctx.measureText(model).width > available) {
    let length = Math.min(model.length, Math.floor(available / ctx.measureText('i').width))
    do {
      label = model.slice(0, --length) + '…'
    } while (length > 0 && ctx.measureText(label).width > available)
  }
  ctx.restore()
  return label
}

function tooltip(samples) {
  return {
    displayColors: false,
    padding: TOOLTIP_PADDING,
    filter: item => item.datasetIndex === 0,
    callbacks: {
      title: items => items.length ? fullTime(samples[items[0].dataIndex]) : '',
      label({ dataIndex, chart }) {
        const row = samples[dataIndex]
        const rate = row.rate == null ? 'N/A' : speed(row.rate) + ' tok/s'
        const lines = [rate + '   ·   ' + price(row.cost, true), (row.tokens?.toLocaleString('en-US') ?? 'N/A') + ' tokens']
        if (row.models.length > 1) lines.push(row.models.length + ' models · see history')
        if (row.models.length === 1) lines.push(tooltipModel(chart, row.models[0]))
        return lines
      }
    }
  }
}

function speedData(samples, average, color) {
  const datasets = [{
    label: 'Speed',
    data: samples.map(row => row.rate),
    borderColor: color,
    borderWidth: 2,
    pointBackgroundColor: color,
    pointBorderWidth: 0,
    pointRadius: samples.length > DENSE_POINTS ? 1.5 : 3,
    pointHoverRadius: 5,
    spanGaps: false,
    cubicInterpolationMode: 'monotone',
    fill: true,
    backgroundColor({ chart }) {
      const area = chart.chartArea
      if (!area) return 'transparent'
      const gradient = chart.ctx.createLinearGradient(0, area.top, 0, area.bottom)
      gradient.addColorStop(0, color + '55')
      gradient.addColorStop(1, color + '03')
      return gradient
    }
  }]
  if (average != null && samples.length > 1) {
    datasets.push({
      label: 'Session average',
      data: samples.map(() => average),
      borderColor: color + 'aa',
      borderDash: [4, 4],
      borderWidth: 1,
      pointRadius: 0,
      pointHoverRadius: 0
    })
  }
  return datasets
}

function costData(samples, color) {
  return [{
    label: 'Cost',
    data: samples.map(row => row.cost),
    backgroundColor: color + 'cf',
    hoverBackgroundColor: color,
    maxBarThickness: MAX_BAR_WIDTH,
    borderRadius: 3
  }]
}

function draw(canvas, samples, isSpeed, average) {
  const key = isSpeed ? 'rate' : 'cost'
  const hasData = samples.some(row => row[key] != null)
  const free = !isSpeed && hasData && samples.every(row => row.cost === 0)
  const note = canvas.nextElementSibling
  canvas.hidden = !hasData || free
  note.hidden = !canvas.hidden
  if (canvas.hidden) {
    note.textContent = free ? 'All recorded costs are $0.00' : isSpeed ? 'Timing unavailable' : 'Cost unavailable'
    return
  }
  const style = getComputedStyle(document.documentElement)
  const token = name => style.getPropertyValue(name).trim()
  const color = token(isSpeed ? '--speed' : '--cost')
  const ticks = { color: token('--muted'), font: { size: 10, family: style.fontFamily } }
  const datasets = isSpeed ? speedData(samples, average, color) : costData(samples, color)
  const labels = samples.map(clockLabel)
  const sameDay = new Date(samples[0].completedAt).toDateString() === new Date(samples.at(-1).completedAt).toDateString()
  if (!sameDay) {
    const date = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    samples.forEach((row, index) => { labels[index] = date.format(row.completedAt) })
  }
  new window.Chart(canvas, {
    type: isSpeed ? 'line' : 'bar',
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: 'index', axis: 'x', intersect: false },
      plugins: { legend: { display: false }, tooltip: tooltip(samples) },
      scales: {
        x: {
          offset: true,
          border: { display: false },
          grid: { display: false },
          ticks: { ...ticks, maxRotation: 0, autoSkipPadding: 12, maxTicksLimit: 6 }
        },
        y: {
          beginAtZero: true,
          border: { display: false },
          grid: { color: token('--plot-line'), drawTicks: false },
          afterFit(scale) { scale.width = AXIS_WIDTH },
          ticks: {
            ...ticks, maxTicksLimit: 4, padding: 5,
            callback: value => value > 0 && value < 0.00001 ? value.toExponential(1) : axisNumber.format(value)
          }
        }
      }
    }
  })
}

const speedChart = document.querySelector('#speed-chart')
const costChart = document.querySelector('#cost-chart')

export function clearCharts() {
  window.Chart.getChart(speedChart)?.destroy()
  window.Chart.getChart(costChart)?.destroy()
}

export function plot({ samples, averageRate }) {
  clearCharts()
  if (!samples.length) return
  draw(speedChart, samples, true, averageRate)
  draw(costChart, samples, false)
}
