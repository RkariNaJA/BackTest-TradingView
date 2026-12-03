# RSI Backtester

**Turns an RSI trading idea into a TradingView-style chart with buy/sell markers, profit and win rate, for any crypto pair.**

<p>
  <img alt="Node.js ≥20" src="https://img.shields.io/badge/Node.js-%E2%89%A520-339933?logo=nodedotjs&logoColor=white">
  <img alt="JavaScript ES modules" src="https://img.shields.io/badge/JavaScript-ES%20modules-F7DF1E?logo=javascript&logoColor=black">
  <img alt="Lightweight Charts 4.2.0" src="https://img.shields.io/badge/Lightweight%20Charts-4.2.0-131722?logo=tradingview&logoColor=white">
  <img alt="Data: TradingView-API" src="https://img.shields.io/badge/data-TradingView--API-2962FF">
  <img alt="Tests: 5 passing" src="https://img.shields.io/badge/tests-5%20passing-26A69A">
</p>

For anyone who wants to know whether an RSI rule would actually have made money on a coin before
trusting it. It runs on your own PC, needs no TradingView account, and places no orders: it only
reads historical candles and simulates trades.

<img src="docs/images/backtest.png" alt="RSI levels backtest on BINANCE:BTCUSDT 4h: candles with Buy and Sell markers, RSI panel with 30/70 levels, results panel and trade list" width="900">

```
coin + timeframe → TradingView candles → RSI rule → simulated trades → chart markers + profit / win rate
```

## The problem it solves

The manual way is to scroll back through a TradingView chart, eyeball where RSI dipped under 30,
and guess how those trades would have gone. That gets three things wrong that this tool gets right:

- **No hindsight.** A trade is decided at the *close* of a candle and filled at the *next* candle's
  open, so the test can never act on a price it could not have known yet.
- **Costs are counted.** Every buy and every sell pays a 0.1% fee plus 0.05% slippage. Small
  winners that look good by eye often turn into losers here.
- **Every trade counts, not the memorable ones.** All signals in the period are simulated, one
  position at a time, and summed into one compounded result and a worst-case drawdown.

## Features

| | |
|---|---|
| **Chart** | Candles plus an RSI panel, zoom/scroll/crosshair synced between them, OHLC + RSI legend |
| **Two strategies** | **RSI levels**: buy when RSI crosses back above the buy level, sell when it crosses back below the sell level (long only). **RSI divergence**: the TradingView-API reference rule with an EMA 200 trend filter (long and short), 2% stop, 2:1 target |
| **Symbol search** | Type `BTC` and pick from every exchange TradingView lists: Binance, OKX, Bybit, Coinbase, Kraken… with spot / perp / futures shown. `OKX:BTC` searches one exchange |
| **Your settings** | RSI length, buy/sell levels, any `EXCHANGE:PAIR` symbol, 1h / 4h / 1D, 6 months / 1 year / 2 years |
| **Results** | Net profit, win rate, trade count, max drawdown, and a clickable trade list that jumps the chart to each trade |
| **Drawing tools** | Horizontal line, trend line, zone box: select, drag, delete. Zones below price turn green (support), above turn red (resistance). Saved per coin in your browser, never used by the backtest |

Sample output, `BINANCE:BTCUSDT`, 4h, 2 years, RSI(14) 30/70, run on 3 Dec 2026 (the picture above):

| Net profit | Win rate | Trades | Max drawdown |
|---|---|---|---|
| −37.9% | 66.7% | 18 | −56.1% |

A high win rate with a net loss: a few large losing trades outweighed many small wins. Spotting that
is the reason the tool exists. Past results say nothing about future returns.

## Screenshots

<table>
  <tr>
    <td><img src="docs/images/symbol-search.png" alt="Symbol search listing BTCUSDT on Binance, OKX, Bybit, KuCoin, Coinbase and more" width="440"><br><sub><b>Symbol search</b>: type a coin, pick the exchange</sub></td>
    <td><img src="docs/images/divergence.png" alt="RSI divergence strategy with EMA 200 line, Short and Cover markers" width="440"><br><sub><b>Divergence strategy</b>: EMA 200 filter, long and short</sub></td>
  </tr>
</table>

## Running it

This app uses a local clone of [TradingView-API](https://github.com/Mathieu2301/Tradingview-API),
expected as a sibling folder named `Tradingview-API`:

```
Trading View Demo/
├── Tradingview-API/   ← git clone https://github.com/Mathieu2301/Tradingview-API
└── backtest-web/      ← this project
```

```bash
# once: build the library
cd Tradingview-API && npm ci && npm run build

# once: install this app
cd ../backtest-web && npm install

# every time
npm start          # then open http://localhost:3000   (Ctrl + C to stop)
```

- ⚠️ **Needs internet**: candles come from TradingView, and the chart library loads from unpkg.com.
- ⚠️ **Anonymous data is limited**: without an account, TradingView may return less history than
  asked for (mostly on 1h). The page says so when that happens.
- ⚠️ **No authentication**: the server only listens on `127.0.0.1`, so only your own PC can open it.
- ⚠️ **Unofficial data source**: TradingView-API is a community project, not a TradingView product,
  and can break if TradingView changes its site.

## Under the hood

| File | What it does |
|---|---|
| [`src/server.js`](src/server.js) | Local HTTP server: validates settings, downloads candles (cached 5 min), symbol search, serves the page |
| [`src/strategies.js`](src/strategies.js) | The two RSI strategies and their trade simulation, using the library's backtest helpers |
| [`public/app.js`](public/app.js) | Charts, markers, crosshair sync, settings panel, results and trade list |
| [`public/drawings.js`](public/drawings.js) | Line, trend line and zone box tools, drawn as a chart plugin |
| [`public/symbol-search.js`](public/symbol-search.js) | Search box suggestions across exchanges, with keyboard and mouse picking |
| [`tests/strategies.test.js`](tests/strategies.test.js) | Fill timing, warm-up, open-position and cost tests for the strategies |

## Documentation

[`docs/DEVELOPER-GUIDE.md`](docs/DEVELOPER-GUIDE.md): setup details, how each strategy trades,
every setting and its limits, the API, file tree and known caveats.

<sub>Not in the repository: `node_modules/` (recreate with `npm install`) and your drawings, which
live in your browser's local storage. Candles are never saved to disk: they are downloaded from
TradingView and kept in memory for 5 minutes.</sub>
