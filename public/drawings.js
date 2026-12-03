// Drawing tools for a Lightweight Charts candle series: horizontal line, trend line, zone box.
// Points are stored as { time, price } so drawings survive a change of timeframe or period.
// They are saved per symbol in localStorage and never affect the backtest.

const HIT_PX = 6;
const COLORS = { support: '#26a69a', resistance: '#ef5350', neutral: '#2962ff', trend: '#f0b90b' };

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len)) : 0;
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function hexToRgba(hex, alpha) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

export class DrawingTools {
  constructor({ chart, series, container, onToolChange }) {
    Object.assign(this, { chart, series, container, onToolChange });
    this.drawings = [];
    this.times = [];
    this.barSeconds = 3600;
    this.lastClose = null;
    this.tool = 'cursor';
    this.pending = null; // drawing being created
    this.drag = null; // { drawing, startLogical, startPrice, original }
    this.selected = null;
    this.symbol = null;
    this.requestUpdate = () => {};
    series.attachPrimitive(this.primitive());
    this.bindEvents();
  }

  // ---- data and persistence ----

  setData(candles, barSeconds) {
    this.times = candles.map((c) => c.time);
    this.barSeconds = barSeconds;
    this.lastClose = candles.at(-1)?.close ?? null;
    this.requestUpdate();
  }

  setSymbol(symbol) {
    if (symbol === this.symbol) return;
    this.symbol = symbol;
    this.selected = null;
    this.pending = null;
    try {
      this.drawings = JSON.parse(localStorage.getItem(this.storageKey()) || '[]');
    } catch {
      this.drawings = [];
    }
    this.requestUpdate();
  }

  storageKey() {
    return `rsi-backtester:drawings:${this.symbol}`;
  }

  save() {
    try {
      localStorage.setItem(this.storageKey(), JSON.stringify(this.drawings));
    } catch {
      // Storage unavailable (private window): drawings just won't persist.
    }
  }

  clear() {
    this.drawings = [];
    this.selected = null;
    this.save();
    this.requestUpdate();
  }

  setTool(tool) {
    this.tool = tool;
    this.pending = null;
    if (tool !== 'cursor') this.selected = null;
    this.chart.applyOptions({ handleScroll: tool === 'cursor', handleScale: tool === 'cursor' });
    this.container.style.cursor = tool === 'cursor' ? '' : 'crosshair';
    this.onToolChange?.(tool);
    this.requestUpdate();
  }

  // ---- coordinates: time <-> logical bar index (extrapolated beyond the data) ----

  timeToLogical(time) {
    const t = this.times;
    if (!t.length) return 0;
    if (time <= t[0]) return (time - t[0]) / this.barSeconds;
    if (time >= t.at(-1)) return t.length - 1 + (time - t.at(-1)) / this.barSeconds;
    let lo = 0;
    let hi = t.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (t[mid] <= time) lo = mid; else hi = mid;
    }
    return lo + (time - t[lo]) / (t[hi] - t[lo]);
  }

  logicalToTime(logical) {
    const t = this.times;
    if (!t.length) return 0;
    if (logical <= 0) return t[0] + logical * this.barSeconds;
    if (logical >= t.length - 1) return t.at(-1) + (logical - (t.length - 1)) * this.barSeconds;
    const i = Math.floor(logical);
    return t[i] + (logical - i) * (t[i + 1] - t[i]);
  }

  toXY({ time, price }) {
    const x = this.chart.timeScale().logicalToCoordinate(this.timeToLogical(time));
    const y = this.series.priceToCoordinate(price);
    return x === null || y === null ? null : { x, y };
  }

  eventPoint(event) {
    const rect = this.container.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const logical = this.chart.timeScale().coordinateToLogical(x);
    const price = this.series.coordinateToPrice(y);
    if (logical === null || price === null) return null;
    return { x, y, logical, price, time: this.logicalToTime(logical) };
  }

  // ---- hit testing ----

  hitTest(x, y) {
    for (let i = this.drawings.length - 1; i >= 0; i--) {
      const d = this.drawings[i];
      const a = this.toXY(d.points[0]);
      if (!a) continue;
      if (d.type === 'hline' && Math.abs(y - a.y) <= HIT_PX) return d;
      const b = d.points[1] && this.toXY(d.points[1]);
      if (!b) continue;
      if (d.type === 'trend' && distToSegment(x, y, a.x, a.y, b.x, b.y) <= HIT_PX) return d;
      if (d.type === 'box'
        && x >= Math.min(a.x, b.x) - HIT_PX && x <= Math.max(a.x, b.x) + HIT_PX
        && y >= Math.min(a.y, b.y) - HIT_PX && y <= Math.max(a.y, b.y) + HIT_PX) return d;
    }
    return null;
  }

  // ---- mouse and keyboard ----

  bindEvents() {
    // Capture phase: runs before the chart, so a handled click never starts a chart pan.
    this.container.addEventListener('pointerdown', (e) => this.onPointerDown(e), true);
    this.container.addEventListener('mousedown', (e) => {
      if (this.swallowMouse) e.stopPropagation();
      this.swallowMouse = false;
    }, true);
    window.addEventListener('pointermove', (e) => this.onPointerMove(e));
    window.addEventListener('pointerup', (e) => this.onPointerUp(e));
    window.addEventListener('keydown', (e) => this.onKeyDown(e));
  }

  handled(e) {
    e.stopPropagation();
    e.preventDefault();
    this.swallowMouse = true;
  }

  onPointerDown(e) {
    if (e.button !== 0) return;
    const p = this.eventPoint(e);
    if (!p) return;
    const point = { time: p.time, price: p.price };
    if (this.tool === 'cursor') {
      const hit = this.hitTest(p.x, p.y);
      this.selected = hit;
      this.requestUpdate();
      if (!hit) return;
      this.handled(e);
      this.drag = { drawing: hit, startLogical: p.logical, startPrice: p.price, original: hit.points.map((q) => ({ ...q })) };
      return;
    }
    this.handled(e);
    if (this.tool === 'hline') {
      this.finish({ type: 'hline', points: [point] });
    } else if (!this.pending) {
      this.pending = { type: this.tool, points: [point, { ...point }], downX: p.x, downY: p.y };
    } else {
      this.pending.points[1] = point;
      this.finish(this.pending);
    }
    this.requestUpdate();
  }

  onPointerMove(e) {
    const p = this.eventPoint(e);
    if (!p) return;
    if (this.pending) {
      this.pending.points[1] = { time: p.time, price: p.price };
      this.requestUpdate();
    } else if (this.drag) {
      const dl = p.logical - this.drag.startLogical;
      const dp = p.price - this.drag.startPrice;
      this.drag.drawing.points = this.drag.original.map((q) => ({
        time: this.logicalToTime(this.timeToLogical(q.time) + dl),
        price: q.price + dp,
      }));
      this.requestUpdate();
    } else if (this.tool === 'cursor' && e.target instanceof Node && this.container.contains(e.target)) {
      this.container.style.cursor = this.hitTest(p.x, p.y) ? 'move' : '';
    }
  }

  onPointerUp(e) {
    if (this.drag) {
      this.drag = null;
      this.save();
      return;
    }
    // Click-drag-release also creates a two-point drawing.
    const p = this.pending && this.eventPoint(e);
    if (p && Math.hypot(p.x - this.pending.downX, p.y - this.pending.downY) > 8) {
      this.pending.points[1] = { time: p.time, price: p.price };
      this.finish(this.pending);
    }
  }

  onKeyDown(e) {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    if (e.key === 'Escape') this.setTool('cursor');
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.selected) {
      this.drawings = this.drawings.filter((d) => d !== this.selected);
      this.selected = null;
      this.save();
      this.requestUpdate();
    }
  }

  finish({ type, points }) {
    const drawing = { type, points: points.map(({ time, price }) => ({ time, price })) };
    this.drawings.push(drawing);
    this.pending = null;
    this.save();
    this.setTool('cursor');
    this.selected = drawing;
    this.requestUpdate();
  }

  // ---- rendering ----

  colorFor(d) {
    if (d.type === 'trend') return COLORS.trend;
    const prices = d.points.map((q) => q.price);
    if (this.lastClose === null) return COLORS.neutral;
    if (prices.every((v) => v < this.lastClose)) return COLORS.support;
    if (prices.every((v) => v > this.lastClose)) return COLORS.resistance;
    return COLORS.neutral;
  }

  drawAll(ctx, width, layer) {
    const list = this.pending ? [...this.drawings, this.pending] : this.drawings;
    for (const d of list) {
      const a = this.toXY(d.points[0]);
      if (!a) continue;
      const color = this.colorFor(d);
      const b = d.points[1] ? this.toXY(d.points[1]) : null;
      if (layer === 'bottom') {
        if (d.type === 'box' && b) {
          ctx.fillStyle = hexToRgba(color, 0.15);
          ctx.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
        }
        continue;
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = d === this.selected ? 2 : 1.5;
      ctx.beginPath();
      if (d.type === 'hline') {
        ctx.moveTo(0, a.y);
        ctx.lineTo(width, a.y);
      } else if (d.type === 'trend' && b) {
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      } else if (d.type === 'box' && b) {
        ctx.rect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      }
      ctx.stroke();
      if (d === this.selected) {
        ctx.fillStyle = '#fff';
        for (const q of [a, b]) if (q) ctx.fillRect(q.x - 3, q.y - 3, 6, 6);
      }
    }
  }

  primitive() {
    const view = (layer) => ({
      zOrder: () => layer,
      renderer: () => ({
        draw: (target) => target.useMediaCoordinateSpace(({ context, mediaSize }) => {
          this.drawAll(context, mediaSize.width, layer);
        }),
      }),
    });
    const views = [view('bottom'), view('top')];
    return {
      attached: ({ requestUpdate }) => { this.requestUpdate = requestUpdate; },
      detached: () => { this.requestUpdate = () => {}; },
      updateAllViews: () => {},
      paneViews: () => views,
    };
  }
}
