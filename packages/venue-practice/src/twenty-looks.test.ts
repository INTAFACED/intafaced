import http from 'node:http';
import { AddressReader } from '@intafaced/address-reader';
import { MarketReader } from '@intafaced/market-reader';
import { afterEach, expect, it, vi } from 'vitest';
import { traderPast } from './trader-past.js';

const DAY = 86_400_000;
const MINUTE = 60_000;
const NOW = 20_000 * DAY;
const PEOPLE = 20;
const nothing = () => undefined;
const trades = (count: number) =>
  Array.from({ length: count }, (_, n) => ({
    coin: 'BTC',
    px: '60000.0',
    sz: '0.01',
    side: n % 2 ? 'A' : 'B',
    time: NOW - DAY - n * MINUTE,
    startPosition: n % 2 ? '0.01' : '0.0',
    dir: 'Open Long',
    closedPnl: '0.0',
    hash: '0x0',
    oid: n,
    tid: n,
    crossed: true,
    fee: '0.27',
    feeToken: 'USDC',
  }));
const drawn = { accountValueHistory: [[NOW - 100 * DAY, '1000.0']], pnlHistory: [[NOW - 100 * DAY, '0.0']], vlm: '0.0' };
const ANSWERS: Readonly<Record<string, unknown>> = {
  allPerpMetas: [{ universe: [{ name: 'BTC' }], collateralToken: 0 }],
  clearinghouseState: { time: NOW, marginSummary: { accountValue: '1000.0' }, assetPositions: [] },
  userFills: trades(2_000),
  userTwapSliceFills: trades(2_000).map((fill, twapId) => ({ twapId, fill: { ...fill, tid: 10_000 + twapId } })),
  userRole: { role: 'user' },
  userAbstraction: 'default',
  spotClearinghouseState: { balances: [] },
  portfolio: ['day', 'week', 'month', 'allTime', 'perpDay', 'perpWeek', 'perpMonth', 'perpAllTime'].map((name) => [name, drawn]),
};

/** What the exchange counts for a question, and one more for every twenty lines of its answer. */
const WEIGHS: Readonly<Record<string, number>> = { clearinghouseState: 2, spotClearinghouseState: 2, userRole: 60 };
const HAS_LINES = /^user(Fills|TwapSliceFills|NonFunding|Funding)/;
const LATEST = { userFillsByTime: 'userFills', userTwapSliceFillsByTime: 'userTwapSliceFills' } as Record<string, string>;
const timeOf = (row: object): number => Number(Reflect.get('fill' in row ? Object(row.fill) : row, 'time'));
const answerTo = ({ type, startTime = 0, endTime = NOW }: { type: string; startTime?: number; endTime?: number }): unknown => {
  const rows = ANSWERS[LATEST[type] ?? type] ?? [];
  if (!LATEST[type] || !Array.isArray(rows)) return rows;
  return rows
    .filter((row) => timeOf(row) >= startTime && timeOf(row) <= endTime)
    .reverse()
    .slice(0, 2_000);
};

let server: http.Server | null = null;
afterEach(() => {
  vi.useRealTimers();
  server?.closeAllConnections();
  server?.close();
});
/** The network of the machine goes on in real time, and only the reader's minutes are moved. */
const settle = async () => {
  for (let n = 0; n < 40; n += 1) await new Promise((done) => setImmediate(done));
};

// Catches: many people looking at traders at once who use up what the exchange allows, while the desk waits for its charts.
it('twenty people who look at once share one small part of each minute, and a chart opened meanwhile goes first', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: NOW });
  const past: { readonly atMs: number; readonly weight: number }[] = [];
  const charts: number[] = [];
  const reader = new MarketReader({
    clock: Date.now,
    warn: () => undefined,
    events: { onBook: nothing, onTrades: nothing, onPrices: nothing, onAway: nothing },
    fetch: async (_url, { body }) => {
      if (JSON.parse(body).type === 'candleSnapshot') charts.push(Date.now());
      return { ok: true, status: 200, text: async () => '[]' };
    },
  });
  // What this reader asks beside the prices, counted as the exchange counts it: once the answer is there, whatever was set aside for it.
  const count = (type: string, answer: unknown) => {
    const lines = HAS_LINES.test(type) && Array.isArray(answer) ? Math.ceil(answer.length / 20) : 0;
    if (type !== 'allPerpMetas') past.push({ atMs: Date.now(), weight: (WEIGHS[type] ?? 20) + lines });
  };
  const turns = new Set<string>();
  const addresses = new AddressReader({
    clock: Date.now,
    allowance: {
      held: (ms) => reader.held(ms),
      room: async (weight, turn, signal) => {
        turns.add(turn);
        return reader.room(weight, turn, signal);
      },
    },
    fetch: async (_url, { body }) => {
      const question = JSON.parse(body);
      const answer = answerTo(question);
      count(question.type, answer);
      return { ok: true, status: 200, text: async () => JSON.stringify(answer) };
    },
  });
  const answers = traderPast({ addresses, prices: reader, listed: () => [], book: () => Promise.reject(new Error('no book')), dexs: [] });
  server = http.createServer((req, res) => void answers(req, res));
  await new Promise<void>((done) => server?.listen(0, '127.0.0.1', done));
  const at = server.address();
  const port = typeof at === 'object' && at ? at.port : 0;
  const done: number[] = [];
  for (let n = 0; n < PEOPLE; n += 1) {
    const address = `0x${String(n + 10).repeat(20)}`;
    const req = http.request({ port, host: '127.0.0.1', method: 'POST', path: '/trader-past/account' }, (res) => {
      res.resume();
      done.push(res.statusCode ?? 0);
    });
    req.end(JSON.stringify({ address, startMs: NOW - 90 * DAY, endMs: NOW }));
  }
  await settle();
  const waited: number[] = [];
  for (let minute = 0; minute < 60 && done.length < PEOPLE; minute += 1) {
    // Somebody opens a chart in every minute of it.
    const askedMs = Date.now();
    const before = charts.length;
    void reader.candles({ coin: `C${minute}`, interval: '1h', startMs: NOW - DAY, endMs: NOW }).catch(() => undefined);
    for (let step = 0; step < 60; step += 1) {
      await vi.advanceTimersByTimeAsync(1_000);
      if (step % 5 === 0) await settle();
    }
    waited.push((charts[before] ?? Number.POSITIVE_INFINITY) - askedMs);
  }
  expect(done).toEqual(Array.from({ length: PEOPLE }, () => 200));
  const most = Math.max(
    ...past.map(({ atMs }) =>
      past.filter((one) => one.atMs >= atMs && one.atMs < atMs + MINUTE).reduce((all, { weight }) => all + weight, 0),
    ),
  );
  // `follow` in packages/market-reader/src/info.ts: of 1,200 points a minute. Each of them has two full lists, which cost
  // six times what the question did.
  expect(most).toBeLessThanOrEqual(300);
  expect(past.length).toBeGreaterThan(PEOPLE * 6);
  expect(past.filter(({ weight }) => weight === 120).length).toBeGreaterThanOrEqual(PEOPLE * 2);
  expect([...turns].sort()).toEqual(['first', 'follow']);
  expect(Math.max(...waited)).toBeLessThanOrEqual(1_000);
  reader.close();
  addresses.close();
});
