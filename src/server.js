// Local web server: serves the page and runs backtests on TradingView candles.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getCandles, searchMarkets } from '@mathieuc/tradingview/data';
import { runStrategy, WARMUP_BARS, COSTS, DIVERGENCE_EXIT } from './strategies.js';

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));
const TIMEFRAMES = { 60: 3600, 240: 14400, D: 86400 };
const PERIODS = new Set([0.5, 1, 2]);
const CACHE_MS = 5 * 60_000;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

// Candles are cached so changing RSI settings re-runs instantly without re-downloading.
const cache = new Map();

async function loadCandles(symbol, timeframe, years) {
  const key = `${symbol}|${timeframe}|${years}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit;
  const requested = Math.ceil((years * 365.25 * 86_400) / TIMEFRAMES[timeframe]) + WARMUP_BARS;
  const candles = await getCandles({ symbol, timeframe, count: requested, timeoutMs: 120_000 });
  const entry = { candles, requested, at: Date.now() };
  cache.set(key, entry);
  return entry;
}

class BadRequest extends Error {}

// Symbol suggestions for the search box, from TradingView's own symbol search (crypto only).
const SEARCH_LIMIT = 30;
const searchCache = new Map();

async function handleSearch(params) {
  const q = (params.get('q') || '').trim().toUpperCase();
  if (!q || !/^(?:[A-Z0-9_.]{1,20}:)?[A-Z0-9_.!]{0,30}$/.test(q)) throw new BadRequest('Search like BTC, BTCUSDT or OKX:BTC');
  const hit = searchCache.get(q);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.results;
  const markets = await searchMarkets(q, { type: 'crypto' });
  // A futures listing can share its id with the spot pair (COINBASE:ETHUSD); both load the same chart, so keep one.
  const seen = new Set();
  const unique = markets.filter((m) => !seen.has(m.id) && seen.add(m.id));
  const results = unique.slice(0, SEARCH_LIMIT).map((m) => ({
    id: m.id, symbol: m.symbol, exchange: m.fullExchange || m.exchange, description: m.description, type: m.type,
  }));
  if (searchCache.size > 500) searchCache.clear();
  searchCache.set(q, { results, at: Date.now() });
  return results;
}

function int(params, name, min, max) {
  const value = Number(params.get(name));
  if (!Number.isInteger(value) || value < min || value > max) throw new BadRequest(`${name} must be a whole number from ${min} to ${max}`);
  return value;
}

function parseQuery(params) {
  let symbol = (params.get('symbol') || '').trim().toUpperCase();
  if (symbol && !symbol.includes(':')) symbol = `BINANCE:${symbol}`;
  if (!/^[A-Z0-9_.]{1,20}:[A-Z0-9_.!]{1,30}$/.test(symbol)) throw new BadRequest('Symbol must look like BINANCE:BTCUSDT');
  const timeframe = params.get('timeframe');
  if (!(timeframe in TIMEFRAMES)) throw new BadRequest('Timeframe must be 60, 240 or D');
  const years = Number(params.get('years'));
  if (!PERIODS.has(years)) throw new BadRequest('Period must be 0.5, 1 or 2 years');
  const strategy = params.get('strategy');
  if (strategy !== 'levels' && strategy !== 'divergence') throw new BadRequest('Strategy must be levels or divergence');
  const rsiLength = int(params, 'rsiLength', 2, 100);
  const buyLevel = int(params, 'buyLevel', 1, 99);
  const sellLevel = int(params, 'sellLevel', 1, 99);
  if (strategy === 'levels' && buyLevel >= sellLevel) throw new BadRequest('Buy level must be lower than sell level');
  return { symbol, timeframe, years, strategy, rsiLength, buyLevel, sellLevel };
}

async function handleBacktest(params) {
  const query = parseQuery(params);
  const { candles, requested } = await loadCandles(query.symbol, query.timeframe, query.years);
  if (candles.length <= WARMUP_BARS + 1) throw new BadRequest(`Only ${candles.length} bars available for ${query.symbol}; need more than ${WARMUP_BARS + 1}`);
  return {
    symbol: query.symbol,
    timeframe: query.timeframe,
    barSeconds: TIMEFRAMES[query.timeframe],
    requestedBars: requested,
    costs: COSTS,
    divergenceExit: DIVERGENCE_EXIT,
    ...runStrategy(candles, query),
  };
}

function send(res, status, body, type = 'application/json') {
  res.writeHead(status, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}

async function serveStatic(pathname, res) {
  const file = normalize(join(PUBLIC_DIR, pathname === '/' ? 'index.html' : pathname));
  if (!file.startsWith(normalize(PUBLIC_DIR))) return send(res, 403, 'Forbidden', 'text/plain');
  try {
    send(res, 200, await readFile(file), MIME[extname(file)] ?? 'application/octet-stream');
  } catch {
    send(res, 404, 'Not found', 'text/plain');
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
  const handler = { '/api/backtest': handleBacktest, '/api/search': handleSearch }[url.pathname];
  if (!handler) return serveStatic(decodeURIComponent(url.pathname), res);
  try {
    send(res, 200, await handler(url.searchParams));
  } catch (error) {
    if (error instanceof BadRequest) return send(res, 400, { error: error.message });
    console.error(error);
    send(res, 502, { error: `Could not load data from TradingView: ${error.message}` });
  }
});

server.on('error', (error) => {
  if (error.code !== 'EADDRINUSE') throw error;
  console.error(`Port ${PORT} is already in use: the backtester (or another app) is probably already running.`);
  console.error(`Open http://localhost:${PORT}, or stop the other one, or pick another port: $env:PORT = '3001'; npm start`);
  process.exit(1);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`RSI backtester running at http://localhost:${PORT}  (Ctrl + C to stop)`);
});
