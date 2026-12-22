import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

const STEP_MS = { '5m': 300_000, '15m': 900_000, '1h': 3_600_000, '4h': 14_400_000 };
const INTERVALS = Object.keys(STEP_MS);
const TICK_MS = 25;
const FRAME_MS = 16;
export const FRAMES_A_SECOND = 62;
const FAST = { tradesPerSecond: 40, bookPerSecond: 20, candlePerSecond: 10 };

export async function clockInFrames(page) {
  await page.clock.install({ time: DEMO_NOW });
  page.clock.setFixedTime = async () => {};
  return {
    pause: async () => page.clock.pauseAt((await page.evaluate(() => Date.now())) + 5_000),
    frame: async () => {
      await page.clock.runFor(FRAME_MS);
      await page.evaluate(() => void document.body.offsetHeight);
    },
  };
}

const recorded = (url) => demoAnswer(`http://x${url}`, 'GET', null, { signedIn: true, now: DEMO_NOW })?.json?.value;
const placesOf = (text) => (String(text).split('.')[1] ?? '').length;

function marketWorld(symbol) {
  const book = recorded(`/api/v1/venue/book?depth=20&symbol=${symbol}`);
  if (!book) return null;
  const places = Math.max(...[...book.bids, ...book.asks].map((level) => placesOf(level.price)));
  const middle = (Number(book.bids[0].price) + Number(book.asks[0].price)) / 2;
  const candles = Object.fromEntries(
    INTERVALS.map((interval) => {
      const last = (recorded(`/api/v1/venue/candles?interval=${interval}&limit=240&symbol=${symbol}`) ?? []).at(-1);
      const t = Math.floor(DEMO_NOW / STEP_MS[interval]) * STEP_MS[interval];
      if (!last || Date.parse(last.openAt) < t) return [interval, { t, o: middle.toFixed(places), h: middle, l: middle, v: 0 }];
      return [interval, { t, o: last.openPrice, h: Number(last.highPrice), l: Number(last.lowPrice), v: Number(last.baseVolume) }];
    }),
  );
  return { book, places, step: 10 ** -places, price: middle, middle, candles, trades: 0 };
}

export async function fastMarket(page) {
  const worlds = Object.fromEntries(['BTC-PERP', 'ETH-PERP'].map((symbol) => [symbol, marketWorld(symbol)]));
  await page.addInitScript(
    ({ worlds, rate, tickMs, start }) => {
      const sockets = new Set();
      const feed = { sent: { book: 0, trades: 0, candles: 0 }, ticks: 0, lastTrade: {}, opened: 0 };
      Object.defineProperty(window, '__feed', { value: feed });
      let seed = 7;
      const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
      const inOwnTask = (run) => void setTimeout(run, 0);
      const levels = (w, side, sign) =>
        w.book[side]
          .slice(0, 20)
          .map((level, i) => [
            (w.price + sign * w.step * 5 * (i + 1)).toFixed(w.places),
            (Number(level.amount) * (0.5 + random())).toFixed(5),
          ]);
      const snapshot = (market, sub, w) => ({
        type: 'snapshot',
        marketId: market,
        sequence: sub.seq,
        bids: levels(w, 'bids', -1),
        asks: levels(w, 'asks', 1),
      });
      const keyOf = (c) => `${c.ch}:${c.market}:${c.interval ?? ''}`;

      class SimulatedStream extends EventTarget {
        constructor(url) {
          super();
          this.url = url;
          this.readyState = 0;
          this.subs = new Map();
          feed.opened += 1;
          sockets.add(this);
          inOwnTask(() => {
            this.readyState = 1;
            this.tell('open', new Event('open'));
          });
        }
        tell(name, event) {
          this[`on${name}`]?.(event);
          this.dispatchEvent(event);
        }
        frame(body) {
          const data = JSON.stringify(body);
          inOwnTask(() => {
            if (this.readyState === 1) this.tell('message', new MessageEvent('message', { data }));
          });
        }
        close() {
          this.readyState = 3;
          sockets.delete(this);
        }
        send(raw) {
          const frame = JSON.parse(raw);
          const channels = frame.channels ?? [];
          if (frame.op === 'unsubscribe') return channels.forEach((c) => this.subs.delete(keyOf(c)));
          if (frame.op === 'subscribe')
            this.frame({
              op: 'ack',
              for: 'subscribe',
              id: frame.id,
              results: channels.map((c, i) => ({ i, ch: c.ch, market: c.market, ok: true })),
            });
          for (const c of channels) {
            const w = worlds[c.market] ?? worlds['ETH-PERP'];
            const sub = { channel: c, seq: 1, w, candle: c.ch === 'candles' ? { ...w.candles[c.interval] } : null };
            this.subs.set(keyOf(c), sub);
            if (c.ch === 'book') this.frame({ ch: 'book', market: c.market, data: snapshot(c.market, sub, w) });
            if (c.ch === 'trades') this.frame({ ch: 'trades', market: c.market, data: { type: 'status', code: 'trades.live' } });
          }
        }
      }
      let Real = window.WebSocket;
      const chosen = new Proxy(function () {}, {
        construct: (_target, args) => (String(args[0]).endsWith('/ws/stream') ? new SimulatedStream(args[0]) : new Real(...args)),
        get: (_target, name) => Real[name],
      });
      Object.defineProperty(window, 'WebSocket', { configurable: true, get: () => chosen, set: (next) => (Real = next) });

      const due = (perSecond) => feed.ticks % Math.round(1000 / tickMs / perSecond) === 0;
      const tick = () => {
        feed.ticks += 1;
        for (const w of Object.values(worlds))
          w.price = Math.min(w.middle + 20 * w.step, Math.max(w.middle - 20 * w.step, w.price + Math.round((random() - 0.5) * 4) * w.step));
        for (const socket of sockets)
          for (const sub of socket.subs.values()) {
            const { channel: c, w } = sub;
            const price = w.price.toFixed(w.places);
            if (c.ch === 'trades' && due(rate.tradesPerSecond)) {
              feed.sent.trades += 1;
              w.trades += 1;
              const tradeId = `sim-${c.market}-${w.trades}`;
              feed.lastTrade[c.market] = { tradeId, price };
              const quantity = (0.0001 + random() * 0.01).toFixed(5);
              const ts = new Date(start + feed.ticks * tickMs).toISOString();
              socket.frame({
                ch: 'trades',
                market: c.market,
                data: { type: 'trade', tradeId, price, quantity, side: random() > 0.5 ? 'buy' : 'sell', ts },
              });
            }
            if (c.ch === 'book' && due(rate.bookPerSecond)) {
              feed.sent.book += 1;
              const fromSequence = sub.seq++;
              socket.frame({ ch: 'book', market: c.market, data: { ...snapshot(c.market, sub, w), fromSequence } });
            }
            if (c.ch === 'candles' && sub.candle && due(rate.candlePerSecond)) {
              feed.sent.candles += 1;
              const k = sub.candle;
              k.h = Math.max(k.h, w.price);
              k.l = Math.min(k.l, w.price);
              k.v += 0.001;
              socket.frame({
                ch: 'candles',
                market: c.market,
                interval: c.interval,
                data: { type: 'candle', t: k.t, o: k.o, h: k.h.toFixed(w.places), l: k.l.toFixed(w.places), c: price, v: k.v.toFixed(5) },
              });
            }
          }
      };
      feed.channels = () => [...sockets].flatMap((socket) => [...socket.subs.keys()]).sort();
      feed.sockets = () => sockets.size;
      let flowing;
      feed.start = () => {
        clearInterval(flowing);
        flowing = setInterval(tick, tickMs);
      };
      feed.stop = () => clearInterval(flowing);
    },
    { worlds, rate: FAST, tickMs: TICK_MS, start: DEMO_NOW },
  );
}

export function chartsDesk(count) {
  const cols = count === 1 ? 1 : count <= 4 ? 2 : 4;
  const rows = Math.ceil(count / cols);
  const [w, h] = [16 / cols, Math.floor(24 / rows)];
  const charts = Array.from({ length: count }, (_, i) => ({
    id: i === 0 ? 'chart' : `chart-${i + 1}`,
    type: 'chart',
    settings: { interval: INTERVALS[Math.floor(i / 2) % INTERVALS.length] },
    grid: { x: (i % cols) * w, y: Math.floor(i / cols) * h, w, h },
  }));
  const side = [
    { id: 'order', type: 'order-entry', settings: {}, grid: { x: 16, y: 0, w: 8, h: 12 } },
    { id: 'depth', type: 'depth', settings: {}, grid: { x: 16, y: 12, w: 4, h: 12 } },
    { id: 'tape', type: 'tape', settings: {}, grid: { x: 20, y: 12, w: 4, h: 12 } },
  ];
  const members = Object.fromEntries([...charts, ...side].map((panel, i) => [panel.id, i < count && i % 2 === 1 ? 'blue' : 'green']));
  const perp = (symbol) => ({ symbol, venue: 'venue', kind: 'perpetual' });
  const groups = { green: perp('BTC-PERP'), ...(count > 1 ? { blue: perp('ETH-PERP') } : {}) };
  return { v: 2, columns: 24, panels: [...charts, ...side], links: { members, groups } };
}

const PLAIN = {
  v: 2,
  columns: 24,
  panels: [
    ['account', 'account', 0, 0, 6, 10],
    ['markets', 'watchlist', 0, 10, 6, 14],
    ['positions', 'positions', 6, 0, 12, 24],
    ['order', 'order-entry', 18, 0, 6, 24],
  ].map(([id, type, x, y, w, h]) => ({ id, type, settings: {}, grid: { x, y, w, h } })),
};

export const layoutsWith = (desk) => ({
  layouts: [],
  active: null,
  deleted: [],
  perps: {
    active: 'load',
    layouts: [
      { id: 'load', name: 'Load', savedAt: '2026-12-01T00:00:00.000Z', desk },
      { id: 'plain', name: 'Plain', savedAt: '2026-12-01T00:00:00.000Z', desk: PLAIN },
    ],
  },
});

export async function countDeskWork(page) {
  await page.addInitScript(() => {
    const counts = {
      commits: 0,
      chartUpdate: 0,
      chartSetData: 0,
      priceLinesMade: 0,
      markersSet: 0,
      chartsMade: 0,
      canvasPaints: 0,
      domChanges: 0,
    };
    const work = { counts, charts: [], naming: null };
    Object.defineProperty(window, '__work', { value: work });

    const nameOf = (type) => type?.displayName || type?.name || type?.render?.name || type?.type?.name || 'anonymous';
    const COMPONENTS = new Set([0, 1, 11, 14, 15]);
    const visit = (fiber) => {
      const before = fiber.alternate;
      if (COMPONENTS.has(fiber.tag) && (before === null || (fiber.flags & 1) === 1)) {
        const name = nameOf(fiber.type);
        work.naming[name] = (work.naming[name] ?? 0) + 1;
      }
      if (before !== null && fiber.child === before.child) return;
      for (let child = fiber.child; child; child = child.sibling) visit(child);
    };
    window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      renderers: new Map(),
      supportsFiber: true,
      inject: () => 1,
      onCommitFiberUnmount: () => {},
      onPostCommitFiberRoot: () => {},
      onCommitFiberRoot: (_id, root) => {
        counts.commits += 1;
        if (work.naming) visit(root.current);
      },
    };
    work.startNaming = () => void (work.naming = {});
    work.stopNaming = () => {
      const named = work.naming;
      work.naming = null;
      return named;
    };

    const nextFrame = window.requestAnimationFrame.bind(window);
    let held = null;
    window.requestAnimationFrame = (run) => {
      if (held === null) return nextFrame(run);
      held.push(run);
      return -held.length;
    };
    work.hide = () => {
      held = [];
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    work.show = () => {
      const waiting = held ?? [];
      held = null;
      delete document.visibilityState;
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
      for (const run of waiting) nextFrame(run);
    };

    document.addEventListener('DOMContentLoaded', () =>
      new MutationObserver((list) => (counts.domChanges += list.length)).observe(document.documentElement, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      }),
    );
    const clear = CanvasRenderingContext2D.prototype.clearRect;
    CanvasRenderingContext2D.prototype.clearRect = function (...args) {
      counts.canvasPaints += 1;
      return clear.apply(this, args);
    };

    let library;
    const counted = (object, name, count) => {
      const real = object[name].bind(object);
      object[name] = (...args) => {
        count(...args);
        return real(...args);
      };
    };
    Object.defineProperty(window, 'LightweightCharts', {
      configurable: true,
      get: () => library,
      set: (real) => {
        library = {
          ...real,
          createSeriesMarkers(...args) {
            const made = real.createSeriesMarkers(...args);
            counted(made, 'setMarkers', () => (counts.markersSet += 1));
            return made;
          },
          createChart(element, options) {
            const chart = real.createChart(element, options);
            counts.chartsMade += 1;
            const entry = { element, dataAt: -1, removed: false };
            work.charts.push(entry);
            counted(chart, 'remove', () => (entry.removed = true));
            const addSeries = chart.addSeries.bind(chart);
            chart.addSeries = (...args) => {
              const series = addSeries(...args);
              entry.main ??= series;
              counted(series, 'update', () => (counts.chartUpdate += 1));
              counted(series, 'createPriceLine', () => (counts.priceLinesMade += 1));
              counted(series, 'setData', (rows) => {
                counts.chartSetData += 1;
                if (rows?.length > 0 && series.seriesType() !== 'Histogram') entry.dataAt = performance.now();
              });
              return series;
            };
            return chart;
          },
        };
      },
    });
  });
}
