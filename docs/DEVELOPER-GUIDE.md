# RSI Backtester — Developer Guide

> The project overview is in [`../README.md`](../README.md). This guide is for running and changing the code.

## Requirements

- Node.js 20 or newer (tested on 24.11.1)
- Internet access: TradingView (candles) and unpkg.com (chart library)
- The [TradingView-API](https://github.com/Mathieu2301/Tradingview-API) clone in a sibling folder
  named `Tradingview-API`, **built** (`npm ci && npm run build`), because the app imports its `dist/`
  output

## Setup

```bash
cd "Trading View Demo/Tradingview-API"
npm ci && npm run build

cd ../backtest-web
npm install      # links the library from ../Tradingview-API (package.json: "file:../Tradingview-API")
npm test         # 5 tests, node:test
npm start        # http://localhost:3000
```

Use a different port with the `PORT` environment variable (PowerShell: `$env:PORT = '8080'; npm start`).

If you pull a newer version of TradingView-API, rebuild it (`npm run build` in that folder). This app
picks up the change automatically through the link.

## How a backtest runs

1. The page calls `GET /api/backtest` with the settings.
2. [`src/server.js`](../src/server.js) validates them and downloads
   `period bars + 250 warm-up bars` with `getCandles` from `@mathieuc/tradingview/data`. Candles are
   cached in memory per `symbol|timeframe|period` for 5 minutes, so changing only RSI settings
   re-runs instantly.
3. [`src/strategies.js`](../src/strategies.js) runs the chosen strategy and returns candles, RSI
   (and EMA 200 for divergence), trades and stats.
4. [`public/app.js`](../public/app.js) draws everything.

### Rules shared by both strategies

| Rule | Value |
|---|---|
| Decision | at the **close** of bar *i* |
| Fill | at the **open** of bar *i + 1* |
| Warm-up | first 250 bars: indicators only, no trades (`WARMUP_BARS`) |
| Position size | 100% of equity, one position at a time, no leverage, compounded |
| Costs | 0.1% fee + 0.05% adverse slippage on every entry and exit (`BACKTEST_DEFAULTS` from the library) |
| Last bar | a position still open is closed at the last close, reason `end`, shown as **Open** on the chart |

### RSI levels (`strategy=levels`)

Own implementation, `levelTrades()`, long only:

- **Buy** when RSI crosses up through the buy level: `rsi[i-1] < buy && rsi[i] >= buy`.
- **Sell** when RSI crosses down through the sell level: `rsi[i-1] > sell && rsi[i] <= sell`.
- No stop or target: the RSI cross is the only exit.

RSI is the library's Wilder RSI (`rsi()` from `@mathieuc/tradingview/backtest`). Fills, returns and
metrics use the library's `fillPrice`, `tradeReturn` and `computeMetrics`, so the numbers match its
protocol.

### RSI divergence (`strategy=divergence`)

Uses the library directly: `rsiDivergence({ rsiLength })` for signals and `simulate()` with
`fixedExit({ stopPct: 0.02, targetR: 2 })`:

- **Long**: lower price pivot low with a higher RSI low, close above EMA(200).
- **Short**: higher price pivot high with a lower RSI high, close below EMA(200).
- A pivot is only confirmed 5 bars after it forms, so signals arrive late by design.
- Exit: 2% stop or 2:1 target. When both are hit in the same candle, the stop wins.
- The buy/sell level inputs are disabled; the RSI panel shows 30/70 for reference only.

This is a simplification of the library's full protocol (`examples/honest-backtest`). It does **not**
do the 70/30 in-sample/out-of-sample split, the four alternative exits, or the random-entry
baseline.

### Metrics

From the library's `computeMetrics`:

- **Net profit**: compounded return of all closed trades.
- **Win rate**: share of trades with a positive net return, after costs.
- **Max drawdown**: largest peak-to-trough fall in equity, marked to market at every candle close
  while in a trade.

## Settings and limits

Validated in `parseQuery()` in [`src/server.js`](../src/server.js); bad input returns HTTP 400 with a
message shown in the panel.

| Parameter | Accepted | Default in page |
|---|---|---|
| `symbol` | `EXCHANGE:PAIR`; a bare pair gets `BINANCE:` prefixed | `BINANCE:BTCUSDT` |
| `timeframe` | `60`, `240`, `D` | `240` (4h) |
| `years` | `0.5`, `1`, `2` | `2` |
| `strategy` | `levels`, `divergence` | `levels` |
| `rsiLength` | whole number 2–100 | 14 |
| `buyLevel` / `sellLevel` | whole number 1–99; buy < sell for `levels` | 30 / 70 |

Errors from TradingView (unknown symbol, timeout) return HTTP 502 with the library's message.
Fewer than 252 bars returns 400.

## API

`GET /api/backtest?symbol=…&timeframe=…&years=…&strategy=…&rsiLength=…&buyLevel=…&sellLevel=…`

Response (abridged):

```json
{
  "symbol": "BINANCE:BTCUSDT", "timeframe": "240", "barSeconds": 14400, "requestedBars": 4633,
  "costs": { "fee": 0.001, "slippage": 0.0005 }, "divergenceExit": { "stopPct": 0.02, "targetR": 2 },
  "candles": [{ "time": 1729900800, "open": 0, "high": 0, "low": 0, "close": 0 }],
  "rsi": [{ "time": 1729900800 }, { "time": 1729915200, "value": 48.2 }],
  "ema": null,
  "startTime": 1733500800,
  "trades": [{ "direction": "long", "entryTime": 0, "entryPrice": 0, "exitTime": 0, "exitPrice": 0, "return": 0.031, "reason": "rsi" }],
  "stats": { "trades": 18, "netReturn": -0.166, "winRate": 0.667, "maxDrawdown": 0.458 }
}
```

- Times are Unix seconds (bar open).
- `rsi` and `ema` hold one entry per candle; entries without `value` are warm-up whitespace, which
  keeps both chart panes aligned bar for bar.
- `reason` is one of:
  - `rsi`: the levels rule's exit cross
  - `end`: still open at the last bar
  - one of the library's exit reasons (divergence only): `stop`, `target`, `stop_gap`,
    `target_gap` or `stop_and_target_same_bar`

### Symbol search

`GET /api/search?q=…` returns up to 30 crypto symbols from TradingView's symbol search
(`searchMarkets` from `@mathieuc/tradingview/data`, `type: 'crypto'`):

```json
[{ "id": "OKX:BTCUSDT", "symbol": "BTCUSDT", "exchange": "OKX", "description": "Bitcoin/USDT", "type": "spot" }]
```

- `q` is `TEXT` or `EXCHANGE:TEXT` (letters, digits, `.`, `_`, `!`), case-insensitive. Anything
  else returns 400.
- Results keep TradingView's ranking. Duplicate ids are dropped (a futures listing can share its id
  with the spot pair, e.g. `COINBASE:ETHUSD`, and both load the same candles).
- `type` is `spot`, `swap` (perpetual, ids ending `.P`), `futures`, or occasionally `index`.
- Cached in memory per query for 5 minutes.

The server only listens on `127.0.0.1` and has no authentication. Static files are served from
`public/` only (path traversal returns 403).

## Front end

- **Charts**: [Lightweight Charts 4.2.0](https://github.com/tradingview/lightweight-charts), loaded
  from unpkg. There are two charts: price on top, RSI below. They are kept aligned by syncing the
  visible logical range and mirroring the crosshair. Both use `minimumWidth: 80` on the price scale
  so their x-axes line up.
- **Markers**: one per entry and exit. Long: ▲ Buy and ▼ Sell. Short: ▼ Short and ▲ Cover. Each exit
  marker is labelled with that trade's return.
- **View**: changing symbol, timeframe or period jumps to the last 200 bars. Changing only RSI
  settings keeps your current zoom.
- **Overlapping runs**: starting a backtest aborts the one still loading, and only the latest
  response is drawn, so a slow earlier symbol can't replace a newer one. The symbol box is only
  rewritten with the normalized name (`ethusdt` → `BINANCE:ETHUSDT`) if you haven't typed since.
- **Symbol search**: [`public/symbol-search.js`](../public/symbol-search.js) queries `/api/search`
  150 ms after the last keystroke, aborting the previous request.
  - Each row shows the symbol (matched part in blue), description, `spot` / `perp` / `futures`, and
    exchange. Remote text is inserted with `textContent`, never as HTML.
  - Enter takes the highlighted row only if the list was fetched for the text now in the box;
    otherwise it runs the typed text as is. So typing `BYBIT:SOLUSDT` and pressing Enter at once
    loads exactly that.
  - After a pick the box loses focus, so clicking it again selects the old text for a new search.

| Search action | How |
|---|---|
| Suggest | type a coin (`btc`, `ethusdt`) or `EXCHANGE:coin` (`okx:btc`) |
| Move / pick | `↑` `↓` then `Enter`, or click a row |
| Top result | `Enter` once the list shows |
| Close list | `Esc`, or click elsewhere |
- **Drawings**: [`public/drawings.js`](../public/drawings.js) attaches a series primitive to the
  candle series.
  - Points are stored as `{ time, price }`. They're converted through logical bar indexes, which are
    extrapolated beyond the data, so drawings survive timeframe and period changes.
  - Storage is `localStorage` under `rsi-backtester:drawings:<SYMBOL>`. If storage is blocked, as in
    a private window, drawings still work but aren't saved.
  - Mouse handling runs in the capture phase so drawing or dragging never pans the chart.
  - Colour is picked against the last close: green below, red above, blue across it, yellow for
    trend lines.

| Action | How |
|---|---|
| Horizontal line | tool, then one click |
| Trend line / zone box | tool, then two clicks, or click-drag-release |
| Select / move | cursor tool, click or drag a drawing |
| Delete one | select it, then `Delete` or `Backspace` |
| Delete all on this coin | trash button |
| Cancel | `Esc` |

## File tree

```
backtest-web/
├── README.md                 project landing page
├── docs/
│   ├── DEVELOPER-GUIDE.md    this guide
│   └── images/               README screenshots
├── package.json              start / test scripts, links ../Tradingview-API
├── src/
│   ├── server.js             HTTP server, validation, candle cache, symbol search
│   └── strategies.js         RSI levels + divergence, trade simulation
├── public/
│   ├── index.html            page layout (layout B: chart left, panel right)
│   ├── style.css             TradingView dark theme
│   ├── app.js                charts, markers, panel, trade list
│   ├── drawings.js           drawing tools primitive
│   └── symbol-search.js      search box suggestions
└── tests/
    └── strategies.test.js    node:test suite
```

## Caveats

- **Anonymous TradingView data**: history can be shorter than requested, especially on 1h, and some
  symbols are served from a substitute feed. The panel reports the bars actually received.
- **Live candle**: the last candle is still forming, so results for the most recent bar can change
  between runs.
- **Spot fills only**: no funding rates, no spread beyond the slippage, no partial fills. The search
  also offers perpetual (`.P`) and futures symbols; they are backtested on their candles exactly like
  spot, with no funding, leverage or expiry.
- **Static test badge**: the `tests-5 passing` badge in the README is static; update it by hand when
  tests change.
- **Unofficial data source**: TradingView-API is unofficial, and a TradingView change can break
  candle downloads until the library is updated.

## Changelog

- **Unreleased** (3 Dec 2026): symbol search with suggestions across exchanges (`/api/search`,
  `public/symbol-search.js`). Fix: a slower earlier backtest could replace a newer one, and the symbol
  box overwrote text typed while a backtest was loading. README: main screenshot plus symbol search
  and divergence screenshots (`docs/images/`), and a refreshed sample output.
- **1.0.0** (26 Oct 2026): first version. Includes the RSI levels and divergence strategies, synced
  price and RSI charts, the results panel and trade list, and drawing tools saved per coin.
