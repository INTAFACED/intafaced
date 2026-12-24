/**
 * RULER (branch only, never merged). The recorded market played back, in the words the play-money exchange's reader expects (`testRealMarket` in
 * tooling/scripts/local-test-real-market.mjs is its model). Every number is the real market's; only the times are moved to now.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const MINUTE = 60_000,
  HOUR = 60 * MINUTE,
  DAY = 24 * HOUR;
const LENGTHS = { '1m': MINUTE, '3m': 3 * MINUTE, '5m': 5 * MINUTE, '15m': 15 * MINUTE, '30m': 30 * MINUTE, '1h': HOUR, '2h': 2 * HOUR, '4h': 4 * HOUR, '8h': 8 * HOUR, '12h': 12 * HOUR, '1d': DAY, '3d': 3 * DAY, '1w': 7 * DAY }; // prettier-ignore
const MOST_BARS = 5000;
const text = (price) => String(Number(price.toPrecision(5)));

/** The past, moved so that it reaches now: whole hours, or an hour's candle would begin at twenty past. */
export function movedPast(folder, { now = Date.now() } = {}) {
  const { from } = JSON.parse(fs.readFileSync(path.join(folder, 'recorded.json'), 'utf8'));
  const by = Math.floor((now - from) / HOUR) * HOUR;
  const past = new Map();
  for (const file of fs.readdirSync(path.join(folder, 'past'))) {
    const one = JSON.parse(fs.readFileSync(path.join(folder, 'past', file), 'utf8'));
    for (const rows of Object.values(one.candles)) for (const row of rows) row[0] += by;
    for (const row of one.funding) row[0] += by;
    past.set(one.coin, { ...one, at: one.at + by });
  }
  return { by, past };
}

export function replayedMarket(folder) {
  const recorded = JSON.parse(fs.readFileSync(path.join(folder, 'recorded.json'), 'utf8'));
  const { past } = movedPast(folder);
  // One that was new when it was recorded has hardly a past: every read of it, and of whoever borrowed its past, failed after four seconds.
  const full = (coin) => (past.get(coin)?.candles['1h']?.length ?? 0) > 200;
  const known = [...past.keys()].filter(full);
  console.log('recorded without a past:', [...past.keys()].filter((coin) => !full(coin)).join(' ') || 'none');
  const sockets = new Set();
  const books = new Map();
  const ctxOf = new Map();
  const listCtxs = new Map();
  let wire = null;
  let loops = 0;
  let stopped = false;
  const later = import(pathToFileURL(path.join(REPO, 'packages/venue-hyperliquid/dist/public-wire.js')).href);

  const listOf = (dex) => recorded.asked[JSON.stringify({ type: 'metaAndAssetCtxs', dex })];
  const priceOf = new Map();
  for (const dex of ['', 'xyz']) {
    const list = listOf(dex);
    listCtxs.set(dex, list[1]);
    list[0].universe.forEach(({ name }, i) => priceOf.set(name, Number(list[1][i].markPx)));
  }

  /** A market whose past was not recorded gets another's, at its own price: it costs the same to read and to draw. */
  const pastOf = (coin) => {
    if (full(coin)) return { of: past.get(coin), times: 1 };
    const sum = [...coin].reduce((n, c) => n * 31 + c.charCodeAt(0), 7) >>> 0;
    const of = past.get(known[sum % known.length]);
    return { of, times: (priceOf.get(coin) ?? 1) / Number(of.candles['1h'].at(-1)[4]) };
  };
  const finest = (length) => ['1h', '15m', '5m', '1m'].filter((name) => LENGTHS[name] <= length && length % LENGTHS[name] === 0);
  const candles = ({ coin, interval, startTime, endTime }) => {
    const length = LENGTHS[interval];
    if (!length) return [];
    const { of, times } = pastOf(coin);
    const now = Date.now();
    const offset = interval === '1w' ? 4 * DAY : 0;
    const bars = new Map();
    for (const name of finest(length)) {
      const own = new Map();
      for (const [t, o, h, l, c, v] of of.candles[name] ?? []) {
        if (t < startTime - length || t > Math.min(endTime, now)) continue;
        const at = Math.floor((t - offset) / length) * length + offset;
        const bar = own.get(at);
        if (!bar) own.set(at, { t: at, o: Number(o), h: Number(h), l: Number(l), c: Number(c), v: Number(v), n: 1 });
        else
          Object.assign(bar, {
            h: Math.max(bar.h, Number(h)),
            l: Math.min(bar.l, Number(l)),
            c: Number(c),
            v: bar.v + Number(v),
            n: bar.n + 1,
          });
      }
      for (const [at, bar] of own) if (!bars.has(at)) bars.set(at, bar);
    }
    return [...bars.values()]
      .filter((bar) => bar.t >= startTime)
      .sort((a, b) => a.t - b.t)
      .slice(-MOST_BARS)
      .map(({ t, o, h, l, c, v }) => ({ t, T: t + length - 1, s: coin, i: interval, o: text(o * times), h: text(h * times), l: text(l * times), c: text(c * times), v: String(Number((v / times).toPrecision(8))), n: 3 })); // prettier-ignore
  };
  const whole = (coin) => {
    const book = books.get(coin);
    return book && { coin, time: Date.now(), levels: book.sides.map((side) => side.map(({ px, sz, n }) => ({ px, sz, n: n ?? 1 }))) };
  };
  const answerTo = (body) => {
    if (body.type === 'perpDexs') return recorded.asked[JSON.stringify({ type: 'perpDexs' })];
    if (body.type === 'metaAndAssetCtxs') return listOf(body.dex) && [listOf(body.dex)[0], listCtxs.get(body.dex)];
    if (body.type === 'l2Book') return whole(body.coin);
    if (body.type === 'candleSnapshot') return candles(body.req);
    if (body.type !== 'fundingHistory') return undefined;
    const rows = pastOf(body.coin).of.funding.filter(([t]) => t >= body.startTime && t <= Math.min(body.endTime ?? Date.now(), Date.now()));
    return rows.slice(0, 500).map(([time, fundingRate]) => ({ coin: body.coin, fundingRate, premium: '0', time }));
  };
  const fetch = async (_url, { body }) => {
    const answer = answerTo(JSON.parse(body));
    return { ok: answer !== undefined, status: answer === undefined ? 500 : 200, text: async () => JSON.stringify(answer ?? null) };
  };

  const connect = () => {
    const wanted = new Set();
    const socket = { onopen: null, onmessage: null, onclose: null, onerror: null };
    const link = { wanted, say: (channel, data) => sockets.has(link) && socket.onmessage?.({ data: JSON.stringify({ channel, data }) }) };
    sockets.add(link);
    setImmediate(() => socket.onopen?.());
    return Object.assign(socket, {
      close: () => sockets.delete(link),
      send(data) {
        const { method, subscription: one } = JSON.parse(data);
        if (method === 'ping') return setImmediate(() => link.say('pong'));
        const key = `${one.type}:${one.c ?? one.coin ?? one.dex}`;
        if (method === 'unsubscribe') return wanted.delete(key);
        wanted.add(key);
        setImmediate(() => {
          if (one.type === 'l2' && whole(one.c)) link.say('l2', { s: whole(one.c) });
          if (one.type === 'assetCtxs') link.say('assetCtxs', { dex: one.dex, ctxs: listCtxs.get(one.dex) });
          if (one.type === 'activeAssetCtx' && ctxOf.has(one.coin))
            link.say('activeAssetCtx', { coin: one.coin, ctx: ctxOf.get(one.coin) });
        });
      },
    });
  };
  const tell = (key, channel, data) => {
    for (const { wanted, say } of sockets) if (wanted.has(key)) say(channel, data);
  };

  function play(line, { l2Message, l2Changed }) {
    const { channel, data } = line;
    if (channel === 'l2') {
      const message = l2Message(data);
      const coin = 'whole' in message ? message.whole.coin : message.coin;
      const before = books.get(coin);
      if (!('whole' in message) && !before) return;
      let book;
      try {
        book = 'whole' in message ? message.whole : l2Changed(before, message.change);
      } catch {
        return;
      }
      books.set(coin, book);
      tell(`l2:${coin}`, 'l2', { s: whole(coin) });
    } else if (channel === 'trades') {
      const now = Date.now();
      const rows = data.map((row) => ({ ...row, time: now, tid: row.tid + loops * 1e9 }));
      for (const coin of new Set(rows.map((row) => row.coin))) tell(`trades:${coin}`, 'trades', rows.filter((row) => row.coin === coin)); // prettier-ignore
    } else if (channel === 'assetCtxs') {
      listCtxs.set(data.dex, data.ctxs);
      tell(`assetCtxs:${data.dex}`, 'assetCtxs', data);
    } else if (channel === 'activeAssetCtx') {
      ctxOf.set(data.coin, data.ctx);
      tell(`activeAssetCtx:${data.coin}`, 'activeAssetCtx', data);
    }
  }

  async function run() {
    const tools = await later;
    // The recorder left before the last bytes were on disk: everything up to there is read, and the line that was cut off is left out.
    const all = zlib.gunzipSync(fs.readFileSync(path.join(folder, 'wire.jsonl.gz')), { finishFlush: zlib.constants.Z_SYNC_FLUSH });
    const lines = [];
    for (let from = 0, to = all.indexOf(10); to !== -1; from = to + 1, to = all.indexOf(10, from)) {
      const at = all.indexOf(9, from);
      lines.push([Number(all.toString('utf8', from, at)), all.toString('utf8', at + 1, to)]);
    }
    // The first seconds hold every market's first whole book: they are told at once, and a later round begins behind them.
    const SETTLED = 20_000;
    let i = 0;
    for (; i < lines.length && lines[i][0] < SETTLED; i += 1) play(JSON.parse(lines[i][1]), tools);
    const first = i;
    let began = Date.now() - SETTLED;
    wire = setInterval(() => {
      const due = Date.now() - began;
      while (i < lines.length && lines[i][0] <= due) play(JSON.parse(lines[i++][1]), tools);
      if (i < lines.length || stopped) return;
      loops += 1;
      i = first;
      began = Date.now() - SETTLED;
    }, 20);
  }
  void run().catch((error) => {
    console.error(error);
    process.exit(1);
  });
  return { reader: { fetch, connect }, setPrice: () => false, stop: () => ((stopped = true), clearInterval(wire)) };
}
