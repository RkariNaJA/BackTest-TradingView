import { DrawingTools } from './drawings.js';
import { attachSymbolSearch } from './symbol-search.js';

const { createChart, CrosshairMode, LineStyle } = window.LightweightCharts;
const $ = (id) => document.getElementById(id);
const UP = '#26a69a';
const DOWN = '#ef5350';
const BARS_IN_VIEW = 200;

// ---- charts ----

const baseOptions = {
  autoSize: true,
  layout: { background: { color: '#131722' }, textColor: '#d1d4dc' },
  grid: { vertLines: { color: '#1e222d' }, horzLines: { color: '#1e222d' } },
  rightPriceScale: { borderColor: '#2a2e39', minimumWidth: 80 },
  timeScale: { borderColor: '#2a2e39', timeVisible: true, rightOffset: 5 },
  crosshair: { mode: CrosshairMode.Normal },
};

const priceChart = createChart($('price-chart'), { ...baseOptions, timeScale: { ...baseOptions.timeScale, visible: false } });
const rsiChart = createChart($('rsi-chart'), baseOptions);

const candleSeries = priceChart.addCandlestickSeries({
  upColor: UP, downColor: DOWN, borderVisible: false, wickUpColor: UP, wickDownColor: DOWN,
});
const emaSeries = priceChart.addLineSeries({
  color: '#ff9800', lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
});
const rsiSeries = rsiChart.addLineSeries({
  color: '#7e57c2', lineWidth: 1.5, priceLineVisible: false,
  autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }),
});
let levelLines = [];

const drawings = new DrawingTools({
  chart: priceChart,
  series: candleSeries,
  container: $('price-chart'),
  onToolChange: (tool) => {
    document.querySelectorAll('.tool[data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === tool));
  },
});

// Keep both panes scrolled and zoomed together.
let syncing = false;
const syncRange = (target) => (range) => {
  if (!range || syncing) return;
  syncing = true;
  target.timeScale().setVisibleLogicalRange(range);
  syncing = false;
};
priceChart.timeScale().subscribeVisibleLogicalRangeChange(syncRange(rsiChart));
rsiChart.timeScale().subscribeVisibleLogicalRangeChange(syncRange(priceChart));

// ---- state ----

const state = {
  data: null,
  timeframe: '240',
  strategy: 'levels',
  loadedKey: null, // symbol|timeframe|period of the data on screen
  rsiByTime: new Map(),
  candleByTime: new Map(),
  indexByTime: new Map(),
};

// ---- legend and crosshair sync ----

const fmtPrice = (v) => (v === undefined ? '–' : v.toLocaleString(undefined, { maximumFractionDigits: v < 1 ? 6 : v < 100 ? 4 : 2 }));

function showLegend(time) {
  const c = state.candleByTime.get(time);
  if (!c) return;
  const r = state.rsiByTime.get(time);
  const change = ((c.close - c.open) / c.open) * 100;
  $('legend').innerHTML = `O <b>${fmtPrice(c.open)}</b> H <b>${fmtPrice(c.high)}</b> L <b>${fmtPrice(c.low)}</b> `
    + `C <b class="${change >= 0 ? 'up' : 'down'}">${fmtPrice(c.close)} (${change >= 0 ? '+' : ''}${change.toFixed(2)}%)</b>`
    + `&nbsp;&nbsp;RSI <b>${r === undefined ? '–' : r.toFixed(1)}</b>`;
}

const lastTime = () => state.data?.candles.at(-1)?.time;

// Mirror the crosshair into the other pane; the flag stops the mirrored move echoing back.
let mirroring = false;
function onCrosshair(param, other, place) {
  if (mirroring) return;
  mirroring = true;
  if (param.time === undefined) {
    other.clearCrosshairPosition();
    showLegend(lastTime());
  } else {
    place(param.time);
    showLegend(param.time);
  }
  mirroring = false;
}
priceChart.subscribeCrosshairMove((param) => onCrosshair(param, rsiChart, (time) => {
  rsiChart.setCrosshairPosition(state.rsiByTime.get(time) ?? 50, time, rsiSeries);
}));
rsiChart.subscribeCrosshairMove((param) => onCrosshair(param, priceChart, (time) => {
  const candle = state.candleByTime.get(time);
  if (candle) priceChart.setCrosshairPosition(candle.close, time, candleSeries);
}));

// ---- rendering ----

const pct = (v, sign = true) => `${sign && v > 0 ? '+' : ''}${(v * 100).toFixed(1)}%`;
const fmtDate = (t) => new Date(t * 1000).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: '2-digit' });

function markersFor(trades) {
  const markers = [];
  for (const t of trades) {
    const long = t.direction === 'long';
    markers.push({
      time: t.entryTime, position: long ? 'belowBar' : 'aboveBar', color: long ? UP : DOWN,
      shape: long ? 'arrowUp' : 'arrowDown', text: long ? 'Buy' : 'Short',
    });
    markers.push({
      time: t.exitTime, position: long ? 'aboveBar' : 'belowBar', color: long ? DOWN : UP,
      shape: long ? 'arrowDown' : 'arrowUp',
      text: `${t.reason === 'end' ? 'Open' : long ? 'Sell' : 'Cover'} ${pct(t.return)}`,
    });
  }
  return markers.sort((a, b) => a.time - b.time);
}

function setStat(id, text, cls = '') {
  $(id).textContent = text;
  $(id).className = `v ${cls}`;
}

function renderTrades(trades) {
  const table = $('trades');
  table.replaceChildren();
  for (const t of [...trades].reverse()) {
    const row = table.insertRow();
    const long = t.direction === 'long';
    const cells = [long ? '▲ Buy' : '▼ Short', fmtDate(t.entryTime), pct(t.return)];
    cells.forEach((text) => { row.insertCell().textContent = text; });
    row.cells[0].className = long ? 'up' : 'down';
    row.cells[2].className = t.return > 0 ? 'up' : 'down';
    row.title = `Exit ${fmtDate(t.exitTime)} (${t.reason})`;
    row.addEventListener('click', () => {
      const i = state.indexByTime.get(t.entryTime);
      priceChart.timeScale().setVisibleLogicalRange({ from: i - 60, to: i + 60 });
    });
  }
  if (!trades.length) table.insertRow().insertCell().textContent = 'No trades in this period.';
}

function strategyHint(data) {
  const costs = `Fee ${data.costs.fee * 100}% + slippage ${data.costs.slippage * 100}% per side.`;
  if (state.strategy === 'divergence') {
    const { stopPct, targetR } = data.divergenceExit;
    return `Repo's RSI divergence rule with EMA 200 trend filter (orange line). Long and short. Exit: ${stopPct * 100}% stop, ${targetR}:1 target. ${costs}`;
  }
  return `Buys when RSI crosses back above ${$('buy-level').value}, sells when it crosses back below ${$('sell-level').value}. Long only. ${costs}`;
}

function render(data, moveView) {
  state.data = data;
  state.candleByTime = new Map(data.candles.map((c) => [c.time, c]));
  state.indexByTime = new Map(data.candles.map((c, i) => [c.time, i]));
  state.rsiByTime = new Map(data.rsi.filter((p) => p.value !== undefined).map((p) => [p.time, p.value]));

  const precision = data.candles.at(-1).close < 1 ? 6 : data.candles.at(-1).close < 100 ? 4 : 2;
  candleSeries.applyOptions({ priceFormat: { type: 'price', precision, minMove: 10 ** -precision } });
  candleSeries.setData(data.candles);
  candleSeries.setMarkers(markersFor(data.trades));
  emaSeries.setData(data.ema ?? []);
  rsiSeries.setData(data.rsi);

  levelLines.forEach((line) => rsiSeries.removePriceLine(line));
  const levels = state.strategy === 'levels' ? [Number($('buy-level').value), Number($('sell-level').value)] : [30, 70];
  levelLines = levels.map((price) => rsiSeries.createPriceLine({
    price, color: '#787b86', lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: true, title: '',
  }));

  drawings.setSymbol(data.symbol);
  drawings.setData(data.candles, data.barSeconds);

  const { stats } = data;
  setStat('stat-profit', pct(stats.netReturn), stats.netReturn >= 0 ? 'up' : 'down');
  setStat('stat-winrate', stats.winRate === null ? '–' : pct(stats.winRate, false));
  setStat('stat-trades', String(stats.trades));
  setStat('stat-dd', stats.maxDrawdown ? `−${(stats.maxDrawdown * 100).toFixed(1)}%` : '0%', 'down');
  renderTrades(data.trades);

  const n = data.candles.length;
  let range = `Tested ${fmtDate(data.startTime)} → ${fmtDate(data.candles.at(-1).time)} (${n} bars incl. 250 warm-up).`;
  if (n < data.requestedBars) range += ` TradingView only returned ${n} of ${data.requestedBars} bars requested.`;
  $('range').textContent = range;
  $('strategy-hint').textContent = strategyHint(data);
  showLegend(lastTime());

  if (moveView) priceChart.timeScale().setVisibleLogicalRange({ from: n - BARS_IN_VIEW, to: n + 5 });
}

// ---- running ----

// Only the latest request may touch the page: an older, slower response would
// otherwise overwrite the chart and the symbol box after a newer search.
let inFlight = null;

async function run() {
  inFlight?.abort();
  const request = new AbortController();
  inFlight = request;
  const typed = $('symbol').value;
  const params = new URLSearchParams({
    symbol: typed,
    timeframe: state.timeframe,
    years: $('period').value,
    strategy: state.strategy,
    rsiLength: $('rsi-length').value,
    buyLevel: $('buy-level').value,
    sellLevel: $('sell-level').value,
  });
  $('run').disabled = true;
  $('error').hidden = true;
  $('loading').hidden = false;
  try {
    const res = await fetch(`/api/backtest?${params}`, { signal: request.signal });
    const body = await res.json();
    if (request !== inFlight) return;
    if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
    const key = `${body.symbol}|${params.get('timeframe')}|${params.get('years')}`;
    // Show the normalized name (ethusdt -> BINANCE:ETHUSDT) unless the user has typed since.
    if ($('symbol').value === typed) $('symbol').value = body.symbol;
    render(body, key !== state.loadedKey);
    state.loadedKey = key;
  } catch (error) {
    if (request !== inFlight) return;
    $('error').textContent = error.message;
    $('error').hidden = false;
  } finally {
    if (request === inFlight) {
      inFlight = null;
      $('run').disabled = false;
      $('loading').hidden = true;
    }
  }
}

// ---- controls ----

function selectIn(groupId, attr, value) {
  document.querySelectorAll(`#${groupId} button`).forEach((b) => b.classList.toggle('on', b.dataset[attr] === value));
}

$('timeframes').addEventListener('click', (e) => {
  const tf = e.target.dataset?.tf;
  if (!tf) return;
  state.timeframe = tf;
  selectIn('timeframes', 'tf', tf);
  run();
});

$('strategy').addEventListener('click', (e) => {
  const strategy = e.target.dataset?.strategy;
  if (!strategy) return;
  state.strategy = strategy;
  selectIn('strategy', 'strategy', strategy);
  document.querySelectorAll('.levels-only input').forEach((input) => { input.disabled = strategy !== 'levels'; });
  run();
});

$('tools').addEventListener('click', (e) => {
  const button = e.target.closest('button');
  if (!button) return;
  if (button.id === 'clear-drawings') {
    if (confirm('Delete all drawings on this coin?')) drawings.clear();
    return;
  }
  drawings.setTool(button.dataset.tool);
});

$('run').addEventListener('click', run);
$('period').addEventListener('change', run);
attachSymbolSearch({ input: $('symbol'), list: $('symbol-list'), onPick: run });
for (const id of ['rsi-length', 'buy-level', 'sell-level']) {
  $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });
}

run();
