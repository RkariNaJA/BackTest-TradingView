// The two RSI strategies. Both decide at the close of a bar and fill at the next bar's open,
// with the same fee and slippage as the library's backtest protocol.
import {
  BACKTEST_DEFAULTS, computeMetrics, ema, fillPrice, fixedExit, rsi, rsiDivergence, simulate, tradeReturn,
} from '@mathieuc/tradingview/backtest';

export const COSTS = { fee: BACKTEST_DEFAULTS.fee, slippage: BACKTEST_DEFAULTS.slippage };

// Divergence needs an EMA(200) trend filter, so every run skips this many bars before trading.
export const WARMUP_BARS = 250;

// Exit used by the divergence rule: the library's fixed 2% stop with a 2:1 target.
export const DIVERGENCE_EXIT = { stopPct: 0.02, targetR: 2 };

/**
 * Long-only RSI level rule on precomputed RSI values.
 * Buy when RSI crosses up through `buyLevel`, sell when it crosses down through `sellLevel`.
 * A position still open on the last bar is closed at its close (reason `end`).
 */
export function levelTrades(candles, rsiValues, { buyLevel, sellLevel, start, costs = COSTS }) {
  const crossUp = (i) => i > 0 && rsiValues[i - 1] < buyLevel && rsiValues[i] >= buyLevel;
  const crossDown = (i) => i > 0 && rsiValues[i - 1] > sellLevel && rsiValues[i] <= sellLevel;
  const last = candles.length - 1;
  const trades = [];
  let pos = null;
  const close = (exitBar, level, reason) => {
    const exitPrice = fillPrice('exit', 'long', level, costs.slippage);
    trades.push({
      direction: 'long',
      signalBar: pos.signalBar,
      entryBar: pos.entryBar,
      entryPrice: pos.entryPrice,
      exitBar,
      exitPrice,
      reason,
      return: tradeReturn('long', pos.entryPrice, exitPrice, costs.fee),
      marks: pos.marks,
    });
    pos = null;
  };
  for (let i = start; i <= last; i++) {
    if (pos) {
      if (i === last) {
        close(i, candles[i].close, 'end');
        break;
      }
      if (crossDown(i)) {
        close(i + 1, candles[i + 1].open, 'rsi');
        continue;
      }
      const mark = fillPrice('exit', 'long', candles[i].close, costs.slippage);
      pos.marks.push(tradeReturn('long', pos.entryPrice, mark, costs.fee));
    } else if (crossUp(i) && i < last) {
      pos = {
        signalBar: i,
        entryBar: i + 1,
        entryPrice: fillPrice('entry', 'long', candles[i + 1].open, costs.slippage),
        marks: [],
      };
    }
  }
  return trades;
}

function divergenceTrades(candles, rsiLength, start) {
  const signal = rsiDivergence({ rsiLength });
  const entries = signal(candles)
    .map((s) => ({ direction: s.direction, signalBar: s.bar, entryBar: s.bar + 1 }))
    .filter((e) => e.entryBar < candles.length);
  const { trades } = simulate({
    candles,
    entries,
    exit: fixedExit(DIVERGENCE_EXIT),
    costs: COSTS,
    segment: { name: 'all', start, end: candles.length },
  });
  return trades.map((t) => ({ ...t, reason: t.reason === 'segment_end' ? 'end' : t.reason }));
}

const series = (candles, values) => candles.map((c, i) => (Number.isFinite(values[i])
  ? { time: c.time, value: values[i] }
  : { time: c.time }));

/** Runs one strategy on candles (oldest first) and returns everything the page draws. */
export function runStrategy(candles, { strategy, rsiLength, buyLevel, sellLevel }) {
  const start = Math.min(WARMUP_BARS, candles.length);
  const closes = candles.map((c) => c.close);
  const rsiValues = rsi(closes, rsiLength);
  const raw = strategy === 'divergence'
    ? divergenceTrades(candles, rsiLength, start)
    : levelTrades(candles, rsiValues, { buyLevel, sellLevel, start });
  const metrics = computeMetrics(raw);
  return {
    candles: candles.map(({ time, open, high, low, close }) => ({ time, open, high, low, close })),
    rsi: series(candles, rsiValues),
    ema: strategy === 'divergence' ? series(candles, ema(closes, 200)) : null,
    startTime: candles[start]?.time ?? null,
    trades: raw.map((t) => ({
      direction: t.direction,
      entryTime: candles[t.entryBar].time,
      entryPrice: t.entryPrice,
      exitTime: candles[t.exitBar].time,
      exitPrice: t.exitPrice,
      return: t.return,
      reason: t.reason,
    })),
    stats: {
      trades: metrics.trades,
      netReturn: metrics.netReturn,
      winRate: metrics.winRate,
      maxDrawdown: metrics.maxDrawdown,
    },
  };
}
