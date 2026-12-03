import { test } from 'node:test';
import assert from 'node:assert/strict';
import { levelTrades, runStrategy, WARMUP_BARS } from '../src/strategies.js';

const NO_COSTS = { fee: 0, slippage: 0 };

// Bar i opens at 100 + i and closes at 100 + i + 0.5, so fills are easy to check.
const candles = (n) => Array.from({ length: n }, (_, i) => ({
  time: 1_700_000_000 + i * 3600, open: 100 + i, high: 101 + i, low: 99 + i, close: 100.5 + i, volume: 1,
}));

test('buys at the next open after RSI crosses up through the buy level, sells at the next open after crossing down through the sell level', () => {
  const rsi = [50, 25, 35, 50, 75, 65, 50];
  const [trade, ...rest] = levelTrades(candles(7), rsi, { buyLevel: 30, sellLevel: 70, start: 0, costs: NO_COSTS });
  assert.equal(rest.length, 0);
  assert.equal(trade.signalBar, 2);
  assert.equal(trade.entryBar, 3);
  assert.equal(trade.entryPrice, 103);
  assert.equal(trade.exitBar, 6);
  assert.equal(trade.exitPrice, 106);
  assert.equal(trade.reason, 'rsi');
  assert.ok(Math.abs(trade.return - (106 / 103 - 1)) < 1e-12);
});

test('ignores crosses before the start bar', () => {
  const rsi = [25, 35, 50, 50, 50];
  assert.deepEqual(levelTrades(candles(5), rsi, { buyLevel: 30, sellLevel: 70, start: 2, costs: NO_COSTS }), []);
});

test('closes a position still open on the last bar at its close', () => {
  const rsi = [50, 25, 35, 50, 55];
  const [trade] = levelTrades(candles(5), rsi, { buyLevel: 30, sellLevel: 70, start: 0, costs: NO_COSTS });
  assert.equal(trade.reason, 'end');
  assert.equal(trade.exitBar, 4);
  assert.equal(trade.exitPrice, 104.5);
});

test('fees and slippage reduce the return', () => {
  const rsi = [50, 25, 35, 50, 75, 65, 50];
  const [trade] = levelTrades(candles(7), rsi, { buyLevel: 30, sellLevel: 70, start: 0 });
  assert.ok(trade.return < 106 / 103 - 1);
});

test('runStrategy returns aligned series and stats for both strategies', () => {
  // A wave so RSI swings through both levels and pivots form.
  const bars = Array.from({ length: WARMUP_BARS + 400 }, (_, i) => {
    const mid = 100 + 20 * Math.sin(i / 15) + i * 0.02;
    return { time: 1_700_000_000 + i * 3600, open: mid - 0.3, high: mid + 1, low: mid - 1, close: mid + 0.3, volume: 1 };
  });
  for (const strategy of ['levels', 'divergence']) {
    const out = runStrategy(bars, { strategy, rsiLength: 14, buyLevel: 30, sellLevel: 70 });
    assert.equal(out.candles.length, bars.length);
    assert.equal(out.rsi.length, bars.length);
    assert.equal(out.startTime, bars[WARMUP_BARS].time);
    assert.equal(out.stats.trades, out.trades.length);
    for (const t of out.trades) {
      assert.ok(t.entryTime > bars[WARMUP_BARS].time, 'no trade during warm-up');
      assert.ok(t.exitTime >= t.entryTime);
    }
  }
  const levels = runStrategy(bars, { strategy: 'levels', rsiLength: 14, buyLevel: 30, sellLevel: 70 });
  assert.ok(levels.trades.length > 0, 'the wave should trigger RSI level trades');
  assert.equal(levels.ema, null);
});
