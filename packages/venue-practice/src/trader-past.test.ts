import http from 'node:http';
import { AddressReaderError, type RealFill } from '@intafaced/address-reader';
import { parseAmount } from '@intafaced/ledger-client/money';
import { afterEach, expect, it } from 'vitest';
import type { ListedCoin } from './market.js';
import { traderPast, type TraderPastOptions } from './trader-past.js';

const ADDRESS = `0x${'a1b2'.repeat(10)}`;
const DAY = 86_400_000;
const END = 400 * DAY;
const fill = (atMs: number, id: string): RealFill => ({
  id,
  orderId: id,
  coin: 'BTC',
  side: 'buy',
  price: parseAmount('60000.5'),
  size: parseAmount('0.01'),
  before: 0n,
  made: null,
  taker: true,
  fee: parseAmount('0.27'),
  feeCoin: 'USDC',
  liquidates: false,
  atMs,
});
/** The exchange tells the newest first in one answer and the older ones oldest first, `most` at a time. */
const history = (all: readonly RealFill[], { newest, most, keeps = all.length }: { newest: number; most: number; keeps?: number }) => {
  const told = all.slice(all.length - keeps);
  const asked: string[] = [];
  type Reads = NonNullable<TraderPastOptions['addresses']>;
  const reads: Reads = {
    account: () => Promise.reject(new Error('nobody asks what they hold now')),
    fills: async () => {
      const lines = told.slice(-newest);
      return { lines, fromMs: told.length <= newest ? null : (lines[0]?.atMs ?? null) };
    },
    fillsByTime: async (_: string, { fromMs, untilMs = END }: { fromMs: number; untilMs?: number }) => {
      asked.push('page');
      const inside = told.filter(({ atMs }) => atMs >= fromMs && atMs <= untilMs);
      const lines = inside.slice(0, most);
      const isCut = lines.length < inside.length;
      return { lines, fromMs, truncated: isCut, ...(isCut ? { wholeBeforeMs: lines.at(-1)?.atMs ?? fromMs } : {}) };
    },
    funding: async () => [],
    moves: async () => ({ fromMs: null, lines: [] }),
    record: async () => ({ now: { worth: 0n, futures: 0n }, points: [{ atMs: 0, worth: parseAmount('1000'), made: 0n }], futures: [] }),
    states: async () => [{ list: '', token: 0, worth: 0n, positions: [], atMs: END }],
    role: async () => ({ is: 'account' }),
    others: async () => [],
    othersWithMoney: async () => [],
    marginMoves: async () => [],
    money: async () => 'by list',
    spot: async () => [],
    coins: async () => ({ prices: new Map(), pairs: new Map(), named: new Map() }),
  };
  return { asked, reads };
};

const PRICES: TraderPastOptions['prices'] = { pastCandles: async () => [], pastFunding: async () => ({ rows: [], isFull: false }) };
let server: http.Server;
afterEach(() => new Promise((done) => server.close(done)));
async function door(options: Partial<TraderPastOptions>) {
  const past = traderPast({
    addresses: null,
    prices: PRICES,
    listed: () => [] as readonly ListedCoin[],
    book: () => Promise.reject(new Error('no book')),
    dexs: [],
    ...options,
  });
  server = http.createServer((req, res) => {
    if (!past(req, res)) res.writeHead(418).end();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const at = server.address();
  const url = `http://127.0.0.1:${typeof at === 'object' && at ? at.port : 0}`;
  return async (name: string, body: unknown, headers: Record<string, string> = {}, signal?: AbortSignal) => {
    const res = await fetch(`${url}/trader-past/${name}`, {
      method: 'POST',
      body: JSON.stringify(body),
      headers,
      ...(signal ? { signal } : {}),
    });
    const text = await res.text();
    return { status: res.status, text, body: JSON.parse(text) };
  };
}
const question = { address: ADDRESS, startMs: END - 90 * DAY, endMs: END };

// Catches: trades that are missing between two pages while the answer says that none is.
it('older trades are read page by page up to the newest ones, each of them once', async () => {
  const all = Array.from({ length: 90 }, (_, day) => fill(END - (90 - day) * DAY + 5, String(day)));
  const { reads } = history(all, { newest: 20, most: 30 });
  const got = await (await door({ addresses: reads }))('account', question);
  const { fills, knownFromMs } = got.body;
  expect(fills.map(({ id }: { id: string }) => id)).toEqual([...new Set(fills.map(({ id }: { id: string }) => id))]);
  const since = all.filter(({ atMs }) => atMs >= knownFromMs).map(({ id }) => `${id}:buy`);
  expect(fills.filter(({ atMs }: { atMs: number }) => atMs >= knownFromMs).map(({ id }: { id: string }) => id)).toEqual(since);
  expect(since.length).toBeGreaterThan(20);
  expect(fills[0]).toMatchObject({ price: '60000.5', size: '0.01', before: '0', fee: '0.27' });
});

// Catches: ordinary trades lost between two pages, because the list of the other kind reached further and the next page began behind it.
it('two kinds of trades that end at different moments leave no trade out', async () => {
  const ordinary = Array.from({ length: 80 }, (_, n) => fill(END - 80 * DAY + n * DAY, `a${n}`));
  const slices = [fill(END - 39 * DAY + 5, 's1'), fill(END - 12 * DAY + 5, 's2')];
  const all = [...ordinary, ...slices].sort((a, b) => a.atMs - b.atMs);
  const { reads } = history(all, { newest: 10, most: 1_000 });
  const page = async (_: string, { fromMs, untilMs = END }: { fromMs: number; untilMs?: number }) => {
    const inside = (rows: readonly RealFill[]) => rows.filter(({ atMs }) => atMs >= fromMs && atMs <= untilMs);
    const [told, isCut] = [inside(ordinary).slice(0, 20), inside(ordinary).length > 20];
    const lines = [...told, ...inside(slices)].sort((a, b) => a.atMs - b.atMs);
    return { lines, fromMs, truncated: isCut, ...(isCut ? { wholeBeforeMs: told.at(-1)?.atMs ?? fromMs } : {}) };
  };
  const { body } = await (await door({ addresses: { ...reads, fillsByTime: page } }))('account', question);
  const got = body.fills.filter(({ atMs }: { atMs: number }) => atMs >= body.knownFromMs).map(({ id }: { id: string }) => id);
  expect(got).toEqual(all.filter(({ atMs }) => atMs >= body.knownFromMs).map(({ id }) => `${id}:buy`));
  expect(body.knownFromMs).toBe(END - 40 * DAY);
});

// Catches: minutes of reading thrown away with every new version of svc-follow, so that the answer never comes; and one that goes on for nobody.
it('a reading whose asker is gone goes on for the next one, and stops when nobody comes', async () => {
  const { reads } = history([fill(END - DAY, 'one')], { newest: 20, most: 20 });
  const waiting: (() => void)[] = [];
  const signals: AbortSignal[] = [];
  const states: typeof reads.states = async (address, lists, opts) => {
    if (opts?.signal) signals.push(opts.signal);
    await new Promise<void>((done) => waiting.push(done));
    return reads.states(address, lists, opts);
  };
  const ask = await door({ addresses: { ...reads, states }, staysMs: 300 });
  const askAndLeave = async (asked: typeof question) => {
    const count = signals.length;
    const gone = new AbortController();
    const answer = ask('account', asked, {}, gone.signal).catch(() => 'gone');
    await expect.poll(() => signals.length).toBe(count + 1);
    expect(signals[count]?.aborted).toBe(false);
    gone.abort();
    expect(await answer).toBe('gone');
  };

  await askAndLeave(question);
  const second = ask('account', question);
  // Left later and stopped already: by then the first one's time is over too, and it goes on because somebody asked again.
  await askAndLeave({ ...question, endMs: END - DAY });
  await expect.poll(() => signals[1]?.aborted).toBe(true);
  expect(signals[0]?.aborted).toBe(false);
  waiting[0]?.();
  expect((await second).body.fills).toHaveLength(1);
  expect(signals).toHaveLength(2);

  // What arrived isn't kept: the next question reads again.
  await askAndLeave(question);
  expect(signals).toHaveLength(3);
});

// Catches: a trade made while the others were read, told as one that is missing, and one that is missing told as nothing.
it('looks at what they hold before it reads their trades, and tells all trades up to now', async () => {
  const later = fill(END + 60_000, 'later');
  const { reads } = history([fill(END - DAY, 'before'), later], { newest: 20, most: 20 });
  const order: string[] = [];
  const list = { list: '', token: 0, worth: 0n, positions: [], atMs: END + 90_000 };
  const { body } = await (
    await door({
      addresses: {
        ...reads,
        states: async () => [(order.push('holds'), list)],
        fills: async (address, turn, opts) => (order.push('trades'), reads.fills(address, turn, opts)),
        role: async () => ({ is: 'vault' }),
        others: async () => [{ name: 'second', address: ADDRESS }],
      },
    })
  )('account', question);
  expect(order).toEqual(['holds', 'trades']);
  expect(body).toMatchObject({ role: 'vault', others: 1, openAtMs: END + 90_000 });
  expect(body.fills.map(({ id }: { id: string }) => id)).toEqual(['before:buy', 'later:buy']);
  expect(JSON.stringify(body)).not.toContain(ADDRESS);
});

// Catches: an answer about an empty address, while the same person trades from another one that the exchange shows beside it.
it('names the accounts they trade from only when this one is quiet, those with the most money first', async () => {
  const at = (n: number): string => `0x${String(n).repeat(40)}`;
  const mine = history([], { newest: 20, most: 20 }).reads;
  const trades: Record<string, readonly RealFill[]> = {
    [at(2)]: [fill(END - 91 * DAY, 'old')],
    [at(3)]: [fill(END - 3 * DAY, 'a'), fill(END - 2 * DAY, 'b')],
    [at(5)]: [fill(END - DAY, 'c')],
  };
  const asked: string[] = [];
  const reads: typeof mine = {
    ...mine,
    others: async () => [1, 2, 3, 4, 5, 6].map((n) => ({ name: 'secret', address: at(n) })),
    othersWithMoney: async () => [5, 2, 3, 4, 6, 1].map(at),
    fills: async (address) => {
      asked.push(address);
      return { fromMs: null, lines: trades[address] ?? [] };
    },
  };
  const ask = await door({ addresses: reads });
  const { body, text } = await ask('account', question);
  expect(body.elsewhere).toEqual([
    { address: at(5), lastTradeAtMs: END - DAY },
    { address: at(3), lastTradeAtMs: END - 2 * DAY },
  ]);
  // Five at most cost the exchange's time, and what the trader called them is nobody's business.
  expect(asked).toEqual([ADDRESS, ...[5, 2, 3, 4, 6].map(at)]);
  expect(text).not.toContain('secret');
  // The control: whoever trades here is looked at here.
  trades[ADDRESS] = [fill(END - DAY, 'here')];
  expect((await ask('account', question)).body).toMatchObject({ others: 6, elsewhere: [] });
});

// Catches: a market the exchange has closed since, left out as if nobody could ever have followed there.
it('names the markets that are gone, and what has to stand behind a position in the others', async () => {
  const btc = { coin: 'BTC', dex: null, szDecimals: 5, maxLeverage: 40, onlyIsolated: false };
  const listed = (): ListedCoin[] => [
    {
      ...btc,
      marginTiers: [
        { from: '0', maxLeverage: 40 },
        { from: '150000000', maxLeverage: 20 },
      ],
    },
  ];
  const wanted = { coins: ['BTC', 'OLD', 'xyz:OLD', 'abc:OLD', '@107', 'PURR/USDC', '#12'] };
  const markets = await door({ listed, dexs: ['xyz'] });
  const { body } = await markets('markets', wanted);
  expect(body.filter(({ gone }: { gone: boolean }) => gone).map(({ coin }: { coin: string }) => coin)).toEqual(['OLD', 'xyz:OLD']);
  expect(body[0]).toMatchObject({
    coin: 'BTC',
    gone: false,
    steps: [
      { from: '0', mostLeverage: '40', keep: '0.0125', less: '0' },
      { from: '150000000', mostLeverage: '20', keep: '0.025', less: '1875000' },
    ],
  });
});

it('says nothing about any market before it knows the list of them', async () => {
  expect((await (await door({}))('markets', { coins: ['BTC'] })).status).toBe(503);
});

// Catches: a history the exchange has cut off that is told as if it were whole.
it('says from when on the trades are known when the exchange has dropped the older ones', async () => {
  const all = Array.from({ length: 90 }, (_, day) => fill(END - (90 - day) * DAY + 5, String(day)));
  const { reads } = history(all, { newest: 20, most: 100, keeps: 40 });
  const { body } = await (await door({ addresses: reads }))('account', question);
  expect(body.knownFromMs).toBe(all[50]?.atMs);
  expect(body.fills).toHaveLength(40);
});

// Catches: ten thousand trades of a machine read for minutes, with everybody else waiting, for an answer that nobody can say anything.
it('asks for no older trades where even all of them would be too few days', async () => {
  const asked = async (days: number) => {
    // Ten trades reach over so many days, and the reader could go back three times as far.
    const all = Array.from({ length: 200 }, (_, n) => fill(END - ((200 - n) * days * DAY) / 10 + 5, String(n)));
    const told = history(all, { newest: 10, most: 1_000 });
    const { body } = await (await door({ addresses: told.reads }))('account', question);
    server.close();
    return { pages: told.asked.length, trades: body.fills.length, days: Math.round((END - body.knownFromMs) / DAY) };
  };
  expect(await asked(3)).toEqual({ pages: 0, trades: 10, days: 3 });
  // The control: a little slower, and two weeks can be known.
  expect(await asked(4)).toMatchObject({ days: 16 });
});

// Catches: hours that are paid for twice or left out where one piece ends and the next begins, and trades that wait for them after all.
it('tells what holding cost piece by piece, and the trades without waiting for it', async () => {
  const wanted: { fromMs: number; untilMs: number }[] = [];
  const row = { coin: 'BTC', size: parseAmount('1'), amount: parseAmount('-0.5'), rate: 0n, atMs: END - DAY, samples: 24 };
  const { reads } = history([fill(END - DAY, 'a')], { newest: 5, most: 5 });
  const ask = await door({
    addresses: {
      ...reads,
      funding: async (_: string, { fromMs, untilMs }: { fromMs: number; untilMs: number }) => {
        wanted.push({ fromMs, untilMs });
        return [row];
      },
    },
  });
  expect((await ask('account', { ...question, funding: 'later' })).body).toMatchObject({ funding: [], fills: [{ id: 'a:buy' }] });
  expect(wanted).toEqual([]);
  const piece = { address: ADDRESS, startMs: END - 2 * DAY, endMs: END - 1 };
  expect((await ask('funding', piece)).body).toEqual([{ coin: 'BTC', size: '1', amount: '-0.5', atMs: END - DAY, hours: 24 }]);
  expect(wanted).toEqual([{ fromMs: piece.startMs, untilMs: piece.endMs }]);
  expect((await ask('funding', { ...piece, address: `${ADDRESS}ff` })).status).toBe(400);
});

// Catches: somebody's address in an answer that ends up in a log, whatever goes wrong.
it('no refusal names the address, and whoever asks for somebody outside this machine gets nothing', async () => {
  const failing = {
    ...history([], { newest: 1, most: 1 }).reads,
    fills: () => Promise.reject(new AddressReaderError('down', `no answer about ${ADDRESS}`)),
  };
  const ask = await door({ addresses: failing });
  const all = [
    await ask('account', question),
    await ask('account', { ...question, address: `${ADDRESS}ff` }),
    await ask('account', { ...question, endMs: 0 }),
    await ask('nothing', question),
    await ask('account', question, { 'x-forwarded-for': '203.0.113.9' }),
  ];
  expect(all.map(({ status }) => status)).toEqual([503, 400, 400, 404, 403]);
  for (const { text } of all) expect(text).not.toContain('a1b2');
});

it('past prices go out in the small share of this reader, and without the bar that is still open', async () => {
  const asked: unknown[] = [];
  const bar = { openMs: END - DAY, open: '1', high: '3', low: '0.5', close: '2', volume: '9' };
  const ask = await door({ prices: { ...PRICES, pastCandles: async (q) => (asked.push(q), [bar]) } });
  expect((await ask('bars', { coin: 'BTC', interval: '1h', startMs: END - DAY, endMs: END })).body).toEqual([
    [END - DAY, '1', '3', '0.5', '2'],
  ]);
  expect(asked).toMatchObject([{ coin: 'BTC', interval: '1h', startMs: END - DAY, endMs: END - 1, turn: 'follow' }]);
});

// Catches: a page of rates cut off in the middle and told as if it were all, so that the hours behind it count as nothing.
it('what a long paid a short each hour is told as the exchange wrote it down, and never a page that was cut off', async () => {
  const asked: unknown[] = [];
  const rows = [{ timeMs: END - 3_600_000, rate: '-0.0000077877', premium: null }];
  const past = (isFull: boolean): Partial<TraderPastOptions> => ({
    prices: { ...PRICES, pastFunding: async (q) => (asked.push(q), { rows, isFull }) },
  });
  const question = { coin: 'xyz:BOT', startMs: END - DAY, endMs: END };
  const ask = await door(past(false));
  expect((await ask('rates', question)).body).toEqual([{ coin: 'xyz:BOT', atMs: END - 3_600_000, rate: '-0.0000077877' }]);
  expect(asked).toMatchObject([question]);
  server.close();
  expect((await (await door(past(true)))('rates', question)).status).toBe(400);
});

// Catches: a short told as a long, dollars of another coin counted, and a list with a hole told as a whole one.
it('tells what they hold now with the money behind it, and their trades since a moment', async () => {
  const rest = { profit: 0n, margin: 0n, isolated: false, leverage: 5 };
  const at = (coin: string, size: string, value: string) => ({ ...rest, coin, size: parseAmount(size), value: parseAmount(value) });
  const lists = [
    { list: '', token: 0, worth: parseAmount('900'), positions: [at('BTC', '-0.5', '-30000'), at('ETH', '0', '0')] },
    { list: 'xyz', token: 0, worth: parseAmount('100.5'), positions: [at('xyz:GOLD', '2', '8000')] },
  ];
  const coins = [
    { token: 0, name: 'USDC', total: parseAmount('250.25') },
    { token: 7, name: 'OTHER', total: parseAmount('9') },
  ];
  const all = [fill(END - DAY, 'old'), fill(END - 5, 'a'), fill(END - 3, 'b')];
  const { reads } = history(all, { newest: 9, most: 2 });
  const none = { orders: [], ordersCut: false, sliced: [], leverage: new Map(), steady: true };
  const account: typeof reads.account = async () => ({ ...none, atMs: END, money: 'together', lists, coins });
  const ask = await door({ addresses: { ...reads, account } });
  expect((await ask('standing', { address: ADDRESS })).body).toEqual({
    atMs: END,
    kept: 'together',
    dollars: '250.25',
    futures: '1000.5',
    open: [
      { coin: 'BTC', size: '-0.5', price: '60000' },
      { coin: 'xyz:GOLD', size: '2', price: '4000' },
    ],
  });
  const since = (await ask('trades', { address: ADDRESS, fromMs: END - 10, movesFromMs: END - 10 })).body;
  expect(since.fills.map(({ id }: { id: string }) => id)).toEqual(['a:buy', 'b:buy']);
  expect((await ask('trades', { address: ADDRESS, fromMs: 0, movesFromMs: 0 })).body.fills).toBeNull();
  for (const name of ['standing', 'trades']) {
    expect((await ask(name, { address: 'nobody', fromMs: 0, movesFromMs: 0 })).status).toBe(400);
    expect((await ask(name, { address: ADDRESS, fromMs: 0, movesFromMs: 0 }, { 'x-forwarded-for': '203.0.113.9' })).status).toBe(403);
  }
});
