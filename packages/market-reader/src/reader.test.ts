import { deflateRawSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ctx, FakeSocket, OWN_CTXS, fakeFetch, listings, type Answers } from './fake-exchange.testkit.js';
import { MarketReader, type KeptCandles, type KeptChart, type RealBook, type RealCandle } from './index.js';

const START = 1_797_960_000_000;

const book = (coin: string, bids: [string, string][], asks: [string, string][], time = Date.now() - 1) => ({
  s: { coin, time, levels: [bids, asks].map((side) => side.map(([px, sz]) => ({ px, sz, n: 1 }))) },
});
type Rows = { p: string; s: string }[];
const pack = (payload: unknown) => deflateRawSync(JSON.stringify(payload)).toString('base64');
const change = (coin: string, removed: [number[], number[]], put: [Rows, Rows], time = Date.now()) => ({
  c: coin,
  t: time,
  r: removed,
  l: put,
});
const trade = (coin: string, tid: number, time: number, side = 'B') => ({
  coin,
  side,
  px: '100.0',
  sz: '0.5',
  time,
  tid,
  users: ['0xa', '0xb'],
});

async function following(coins: readonly string[], dexs: readonly string[] = [], answers?: Answers, kept?: KeptCandles) {
  const said: string[] = [];
  const warned: string[] = [];
  const books: RealBook[] = [];
  const sockets: FakeSocket[] = [];
  const { fetch, calls } = fakeFetch(answers);
  const reader = new MarketReader({
    dexs,
    fetch,
    kept,
    connect: (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket;
    },
    warn: (message) => warned.push(message),
    events: {
      onBook: (b) => {
        books.push(b);
        said.push(`book ${b.coin} ${b.bids.map((l) => `${l.px}x${l.sz}`).join(' ')} | ${b.asks.map((l) => `${l.px}x${l.sz}`).join(' ')}`);
      },
      onTrades: (coin, trades) => said.push(`trades ${coin} ${trades.map((t) => `${t.id}:${t.takerSide}`).join(' ')}`),
      onPrices: (p) => said.push(`prices ${p.coin} ${p.mark}`),
      onAway: (names) => said.push(`away ${names.join(' ')}`),
    },
  });
  reader.watch(coins);
  await vi.advanceTimersByTimeAsync(0);
  const last = () => sockets.at(-1)!;
  last().open();
  const heard = () => said.splice(0);
  return { reader, sockets, last, heard, warned, calls, books };
}

const real = (socket: FakeSocket) => {
  socket.confirms();
  socket.say(
    'l2',
    book(
      'BTC',
      [
        ['99.0', '1.0'],
        ['98.0', '2.0'],
      ],
      [
        ['101.0', '1.0'],
        ['102.0', '2.0'],
      ],
    ),
  );
  socket.say('assetCtxs', { dex: '', ctxs: OWN_CTXS });
};
const REAL = ['book BTC 99.0x1.0 98.0x2.0 | 101.0x1.0 102.0x2.0', 'prices BTC 100.0'];

beforeEach(() => vi.useFakeTimers({ now: START }));
afterEach(() => vi.useRealTimers());

describe('the stream', () => {
  it.each([
    ['a change that does not fit', () => ({ u: change('BTC', [[7], []], [[], []]) })],
    ['a crossed book', () => ({ u: change('BTC', [[], []], [[{ p: '101.5', s: '1.0' }], []]) })],
    ['a crossed whole book', () => book('BTC', [['102.0', '1.0']], [['101.0', '1.0']])],
    ['an empty side', () => ({ u: change('BTC', [[0, 1], []], [[], []]) })],
    ['a size that is a number', () => ({ s: { coin: 'BTC', time: Date.now(), levels: [[{ px: '99.0', sz: 1 }], []] } })],
  ])('%s takes the coin away until a whole new book has come', async (_what, message) => {
    const { last, heard, warned, reader } = await following(['BTC']);
    real(last());
    heard();
    const before = last().subscribed().length;
    last().say('l2', message());
    expect(heard()).toEqual(['away BTC']);
    expect(warned).toHaveLength(1);
    expect(last().subscribed().slice(before)).toEqual(['unsubscribe l2:BTC', 'subscribe l2:BTC']);
    last().say('l2', { u: change('BTC', [[0], []], [[], []]) });
    expect(heard()).toEqual([]);
    expect(reader.status().away).toEqual(['BTC']);
    real(last());
    expect(heard()).toEqual(REAL);
    expect(reader.status()).toMatchObject({ away: [], restarts: 0 });
  });
});

// Catches: a book the consumer already has changing under it, and a level lost, doubled or out of place when little of a book is read again.
it('a change moves only what it names, and the books told before it stay as they were', async () => {
  const { reader, last, books } = await following(['BTC']);
  last().say(
    'l2',
    book(
      'BTC',
      [
        ['99.0', '1.0'],
        ['98.0', '2.0'],
        ['97.0', '3.0'],
      ],
      [['101.0', '1.0']],
    ),
  );
  const moved = change(
    'BTC',
    [[0, 2], []],
    [
      [
        { p: '96.0', s: '5.0' },
        { p: '98.0', s: '4.0' },
        { p: '98.5', s: '6.0' },
      ],
      [],
    ],
  );
  last().say('l2', { u: moved });
  last().say('l2', { u: change('BTC', [[], []], [[{ p: '98.0', s: '4.0' }], []], Date.now() + 1) });
  last().say('l2', { u: change('BTC', [[1], []], [[], [{ p: '100.0', s: '7.0' }]], Date.now() + 2) });
  expect(books.map(({ bids, asks }) => [bids, asks].map((side) => side.map(({ px, sz }) => `${px}x${sz}`).join(' ')))).toEqual([
    ['99.0x1.0 98.0x2.0 97.0x3.0', '101.0x1.0'],
    ['98.5x6.0 98.0x4.0 96.0x5.0', '101.0x1.0'],
    ['98.5x6.0 96.0x5.0', '100.0x7.0 101.0x1.0'],
  ]);
  expect(reader.status().restarts).toBe(0);
});

describe('the price is away', () => {
  // Five lines ended on the beta between 31 December and 1 January, and nobody could say whether the exchange or our side had ended them.
  it('says what the exchange closed the line with, and how long it stood', async () => {
    const { last, warned } = await following(['BTC']);
    await vi.advanceTimersByTimeAsync(5_000);
    last().onclose?.({ code: 1001, reason: 'TEST going away' });
    expect(warned.at(-1)).toContain('the stream closed after 5 s (1001 "TEST going away"); it starts again');
  });

  it.each<[string, (socket: FakeSocket) => void, number]>([
    ['the socket closes', (socket) => socket.onclose?.(), 0],
    ['the socket has an error', (socket) => socket.onerror?.(), 0],
    ['a message is not JSON', (socket) => socket.raw('{"chan'), 0],
    ['nothing is heard for 10 seconds', (socket) => void (socket.answersPings = false), 11_000],
    ['pongs come and no book changes for 15 seconds', () => {}, 15_000],
  ])('when %s, and it starts again with nothing old', async (_why, stop, withinMs) => {
    const { last, heard, sockets, reader } = await following(['BTC', 'ETH']);
    real(last());
    last().say('trades', [trade('BTC', 1, START + 1)]);
    heard();
    const first = last();
    const initial = first.subscribed();
    stop(first);
    await vi.advanceTimersByTimeAsync(withinMs);
    expect(heard()).toEqual(['away BTC ETH']);
    expect(first.closed).toBe(true);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(sockets).toHaveLength(2);
    last().open();
    expect(last().subscribed()).toEqual(initial);
    last().say('l2', { u: change('BTC', [[], []], [[], []]) });
    expect(heard()).toEqual([]);
    real(last());
    last().say('trades', [trade('BTC', 1, START + 1), trade('BTC', 2, Date.now() - 500), trade('BTC', 3, Date.now() + 5, 'A')]);
    expect(heard()).toEqual([...REAL, 'prices ETH 10.0', 'trades BTC 3:sell']);
    expect(reader.status()).toMatchObject({ restarts: 1, away: ['ETH'] });
  });
});

// External: for two minutes on 28 December 2026 the list over the line had another number of markets than the list of their names (#19811).
describe('a market list that does not fit its names', () => {
  const [TESLA, GOLD] = ['xyz:TSLA', 'xyz:GOLD'];
  const MARKS: Record<string, string> = { [TESLA]: '400.0', [GOLD]: '389.0', 'xyz:NEW': '7.0' };
  /** `names`: of the list as it can be read. `sends`: what comes over the line every twenty seconds; null is nothing. Only what changed comes quickly. */
  async function watching({ quick = true, first = [TESLA, GOLD] }: { readonly quick?: boolean; readonly first?: readonly string[] } = {}) {
    const now = {
      names: [TESLA, GOLD],
      sends: [TESLA, GOLD] as readonly string[] | null,
      quick,
      tesla: '400.0',
      moves: {} as Record<number, string>,
    };
    const all = await following(['BTC', TESLA, GOLD], ['xyz'], (body) =>
      body.type === 'metaAndAssetCtxs' && body.dex === 'xyz'
        ? [
            { universe: now.names.map((name) => ({ name, szDecimals: 3, maxLeverage: 20, marginTableId: 20 })), marginTables: [] },
            now.names.map((name) => ctx(MARKS[name]!)),
          ]
        : listings(body),
    );
    const { last, heard } = all;
    const list = () => now.sends && last().say('assetCtxs', { dex: 'xyz', ctxs: now.sends.map((name) => ctx(MARKS[name]!)) });
    const wholeBook = (coin: string) => last().say('l2', book(coin, [['380.0', '1.0']], [['410.0', '1.0']]));
    real(last());
    [TESLA, GOLD].forEach(wholeBook);
    if (quick) last().say('fastAssetCtxs', pack(Object.fromEntries(first.map((name) => [name, { markPx: MARKS[name] }]))));
    list();
    heard();
    let second = 0;
    /** Goes on until that second and says what was heard in each. */
    const until = async (end: number) => {
      const said: { readonly at: number; readonly what: string }[] = [];
      while (second < end && !last().closed) {
        const asked = last().subscribed().length;
        await vi.advanceTimersByTimeAsync(1_000);
        second += 1;
        last().confirms();
        for (const coin of [TESLA, GOLD]) if (last().subscribed().indexOf(`subscribe l2:${coin}`, asked) >= 0) wholeBook(coin);
        last().say('l2', { u: change('BTC', [[], []], [[{ p: '97.0', s: `${second}.0` }], []]) });
        now.tesla = now.moves[second] ?? now.tesla;
        // What a market's own prices say, and the main list, go on as ever.
        last().say('activeAssetCtx', { coin: 'BTC', ctx: ctx(`${100 + (second % 2)}.0`) });
        if (now.quick) last().say('fastAssetCtxs', pack(first.includes(TESLA) ? { [TESLA]: { markPx: now.tesla } } : {}));
        if (second % 20 === 0) {
          last().say('assetCtxs', { dex: '', ctxs: OWN_CTXS });
          list();
        }
        said.push(...heard().map((what) => ({ at: second, what })));
      }
      return said;
    };
    return { ...all, now, until, wholeBook };
  }
  const away = (said: readonly { readonly what: string }[]) => said.filter(({ what }) => what.startsWith('away'));
  const LONGER = [TESLA, GOLD, 'xyz:NEW'];

  // Catches: every market without a price, and a stop that misses a dip, because the exchange adds a market to one list; and a quiet market taken for dead.
  it('keeps every market and passes each new mark on at once for the two minutes until the two agree', async () => {
    const { now, until, reader, last, wholeBook } = await watching();
    const said = await until(19);
    now.sends = LONGER;
    now.moves = { 60: '388.9', 62: '400.0', 101: '388.8', 102: '401.0' };
    said.push(...(await until(139)));
    for (const [at, mark] of Object.entries(now.moves)) expect(said).toContainEqual({ at: Number(at), what: `prices ${TESLA} ${mark}` });
    expect(away(said)).toEqual([]);
    // What is told again is the last mark that came by name, never the one from the last list that fitted.
    const marks = said.filter(({ what }) => what.startsWith(`prices ${TESLA} `)).map(({ what }) => what.split(' ')[2]);
    expect(marks.filter((mark, i) => mark !== marks[i - 1])).toEqual(['400.0', '388.9', '400.0', '388.8', '401.0']);
    for (const coin of ['BTC', TESLA, GOLD]) {
      const told = [0, ...said.filter(({ what }) => what.startsWith(`prices ${coin} `)).map(({ at }) => at), 139];
      expect(Math.max(...told.map((at, i) => at - (told[i - 1] ?? 0)))).toBeLessThanOrEqual(20);
    }
    // One that loses its book meanwhile comes back with a whole one and the next list, as ever.
    last().say('l2', { u: change(GOLD, [[7], []], [[], []]) });
    expect(reader.status().away).toEqual([GOLD]);
    last().confirms();
    wholeBook(GOLD);
    await until(140);
    expect(reader.status()).toMatchObject({ away: [], restarts: 0 });

    now.names = LONGER;
    MARKS[GOLD] = '390.0';
    const after = await until(200);
    MARKS[GOLD] = '389.0';
    expect(after.map(({ what }) => what)).toContain(`prices ${GOLD} 390.0`);
    expect(away(after)).toEqual([]);
    expect(reader.status()).toMatchObject({ away: [], restarts: 0 });
  });

  // Catches: a stop judged at an old price for longer than before, because a list that says nothing about its markets counts as one that does.
  it.each<
    [
      string,
      { readonly quick?: boolean; readonly first?: readonly string[] },
      (now: { sends: readonly string[] | null; quick: boolean }) => void,
      number,
    ]
  >([
    ['the list stops coming', {}, (now) => void (now.sends = null), 50],
    ['there are no quick prices', { quick: false }, (now) => void (now.sends = LONGER), 50],
    ['the quick prices stand still', {}, (now) => void ([now.sends, now.quick] = [LONGER, false]), 50],
    ['the quick prices never named one of its markets', { first: [TESLA] }, (now) => void (now.sends = LONGER), 50],
    ['it has not fitted for ten minutes', {}, (now) => void (now.sends = LONGER), 600],
  ])('ends the connection when %s', async (_why, how, goesWrong, afterSeconds) => {
    const { now, until, reader, last } = await watching(how);
    goesWrong(now);
    const said = await until(afterSeconds - 1);
    expect(away(said)).toEqual([]);
    // Without quick prices nothing old is told as if it were new.
    if (!now.quick) expect(said.filter(({ what }) => what.startsWith('prices xyz'))).toEqual([]);
    const line = last();
    await until(afterSeconds);
    expect(line.closed).toBe(true);
    expect(reader.status().restarts).toBe(1);
  });

  // Catches: a list that came once without fitting and then stopped, kept for ever.
  it('ends the connection fifty seconds after the last one when none comes any more', async () => {
    const { now, until, last } = await watching();
    now.sends = LONGER;
    await until(100);
    now.sends = null;
    await until(149);
    const line = last();
    expect(line.closed).toBe(false);
    await until(150);
    expect(line.closed).toBe(true);
  });
});

describe('the books somebody needs', () => {
  const ETH_BOOK = { type: 'l2', c: 'ETH' };
  const ETH = () => ({ channel: 'l2', data: book('ETH', [['9.9', '1.0']], [['10.1', '1.0']]) });

  // Catches: a coin that is away, or misses trades or prices, because its book is not read; and books read that nobody asked for, also after
  // the stream started again.
  it('are the only ones it reads, and every other coin keeps its price and its trades', async () => {
    const { last, heard, reader, sockets } = await following(['BTC', 'ETH']);
    expect(last().subscribed()).toContain('subscribe l2:ETH');
    reader.followBooks(['BTC']);
    expect(last().subscribed().at(-1)).toBe('unsubscribe l2:ETH');
    real(last());
    last().say('l2', ETH().data);
    last().say('trades', [trade('ETH', 1, START + 1)]);
    expect(heard()).toEqual([...REAL, 'prices ETH 10.0', 'trades ETH 1:buy']);
    expect(reader.status()).toMatchObject({ away: [], books: 1 });

    last().onclose?.();
    expect(heard()).toEqual(['away BTC ETH']);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sockets).toHaveLength(2);
    last().open();
    expect(last().subscribed()).toEqual(expect.arrayContaining(['subscribe l2:BTC', 'subscribe trades:ETH']));
    expect(last().subscribed()).not.toContain('subscribe l2:ETH');
    real(last());
    expect(heard()).toEqual([...REAL, 'prices ETH 10.0']);
  });

  // Catches: a market that goes away for everybody each time somebody opens or leaves it, and an old book shown as the live one.
  it('come and go while the coin stays, and each begins with a whole new book', async () => {
    const { last, heard, reader } = await following(['BTC', 'ETH']);
    reader.followBooks(['BTC']);
    real(last());
    heard();
    const before = last().subscribed().length;
    reader.followBooks(['BTC', 'ETH']);
    expect(last().subscribed().slice(before)).toEqual(['subscribe l2:ETH']);
    last().say('trades', [trade('ETH', 1, START + 1)]);
    last().say('l2', { u: change('ETH', [[], []], [[{ p: '9.8', s: '1.0' }], []]) });
    expect(heard()).toEqual(['trades ETH 1:buy']);
    last().confirms();
    last().say('l2', ETH().data);
    expect(heard()).toEqual(['book ETH 9.9x1.0 | 10.1x1.0']);
    expect(reader.status()).toMatchObject({ away: [], books: 2 });

    reader.followBooks(['BTC']);
    last().say('l2', ETH().data);
    last().say('assetCtxs', { dex: '', ctxs: OWN_CTXS });
    expect(heard().filter((said) => said.startsWith('book') || said.startsWith('away'))).toEqual([]);
    reader.followBooks(['BTC', 'ETH']);
    last().say('l2', { u: change('ETH', [[], []], [[{ p: '9.7', s: '1.0' }], []]) });
    expect(heard()).toEqual([]);
  });

  // Catches: a needed book that never comes and is not asked for again, or one nobody needs that is asked for again and again.
  it('are asked for again until they come, and never those of other coins', async () => {
    const { last, reader } = await following(['BTC', 'ETH', 'IDLE']);
    reader.followBooks(['BTC', 'ETH']);
    real(last());
    const before = last().subscribed().length;
    for (let s = 0; s < 14; s += 1) {
      await vi.advanceTimersByTimeAsync(1_000);
      last().say('l2', { u: change('BTC', [[], []], [[{ p: '97.0', s: `${s + 1}.0` }], []]) });
    }
    const again = last().subscribed().slice(before);
    expect(again).toContain('subscribe l2:ETH');
    expect(again.filter((said) => said.includes('IDLE'))).toEqual([]);
  });

  // Catches: a book from before the coin was left, taken for the live one, so that an order fills at a price of long ago.
  it('count only once the exchange has ended the book it sent before', async () => {
    const { last, heard, reader } = await following(['BTC', 'ETH']);
    real(last());
    const before = last().subscribed().length;
    for (let twice = 0; twice < 2; twice += 1) {
      reader.followBooks(['BTC']);
      reader.followBooks(['BTC', 'ETH']);
    }
    expect(last().subscribed().slice(before)).toEqual(['unsubscribe l2:ETH', 'subscribe l2:ETH', 'unsubscribe l2:ETH', 'subscribe l2:ETH']);
    heard();
    const old = book('ETH', [['7.9', '1.0']], [['8.1', '1.0']], START - 600_000).s;
    await vi.advanceTimersByTimeAsync(300);
    last().say('l2', { s: old });
    last().say('l2', { u: change('ETH', [[], []], [[{ p: '7.8', s: '1.0' }], []]) });
    expect(heard()).toEqual([]);
    for (const confirmed of [2, 1]) {
      last().confirms(confirmed);
      last().say('l2', { s: old });
      expect(heard()).toEqual([]);
    }
    last().confirms(1);
    // External: the new book's own time is 0.1 to 0.8 seconds before it was asked for.
    last().say('l2', book('ETH', [['9.9', '1.0']], [['10.1', '1.0']], Date.now() - 900));
    expect(heard()).toEqual(['book ETH 9.9x1.0 | 10.1x1.0']);
  });

  // Catches: an answer of the exchange that comes twice, or a refusal that doesn't say what it means, taken for the end of the book it sent before.
  it.each([
    ['the first request was confirmed again', ['subscribe']],
    ['the end was confirmed again', ['unsubscribe']],
    ['the end was confirmed twice', ['unsubscribe', 'unsubscribe']],
    ['something was refused', ['refused', 'refused']],
  ])('count only once its own request is confirmed, also when %s', async (_what, odd) => {
    const { last, heard, reader } = await following(['BTC', 'ETH']);
    real(last());
    last().say('l2', ETH().data);
    for (let twice = 0; twice < 2; twice += 1) {
      last().confirms();
      await vi.advanceTimersByTimeAsync(600);
      reader.followBooks(['BTC']);
      reader.followBooks(['BTC', 'ETH']);
    }
    heard();
    for (const method of odd)
      if (method === 'refused') last().say('error', 'Invalid subscription');
      else last().say('subscriptionResponse', { method, subscription: ETH_BOOK });
    const late = book('ETH', [['7.9', '1.0']], [['8.1', '1.0']], Date.now() - 300);
    last().say('l2', late);
    expect(heard()).toEqual([]);
    last().confirms();
    last().say('l2', book('ETH', [['8.9', '1.0']], [['9.1', '1.0']], Date.now() - 100));
    expect(heard()).toEqual(['book ETH 8.9x1.0 | 9.1x1.0']);
  });

  // Catches: one lost answer after which a market stays without its book, because every later answer is taken for the one before it.
  it('come with the next request when an answer to the first one is lost', async () => {
    const { last, heard, reader } = await following(['BTC', 'ETH']);
    real(last());
    last().confirms();
    const before = last().subscribed().length;
    reader.followBooks(['BTC']);
    reader.followBooks(['BTC', 'ETH']);
    const comes = () => last().say('l2', book('ETH', [['9.9', '1.0']], [['10.1', '1.0']], Date.now() - 800));
    last().say('subscriptionResponse', { method: 'subscribe', subscription: ETH_BOOK });
    heard();
    comes();
    expect(heard()).toEqual([]);
    for (let s = 1; s < 11; s += 1) {
      await vi.advanceTimersByTimeAsync(1_000);
      last().say('l2', { u: change('BTC', [[], []], [[{ p: '97.0', s: `${s}.0` }], []]) });
    }
    expect(
      last()
        .subscribed()
        .slice(before + 2),
    ).toEqual(['unsubscribe l2:ETH', 'subscribe l2:ETH']);
    heard();
    for (const method of ['unsubscribe', 'subscribe']) last().say('subscriptionResponse', { method, subscription: ETH_BOOK });
    comes();
    expect(heard()).toEqual(['book ETH 9.9x1.0 | 10.1x1.0']);
  });

  const MANY = Array.from({ length: 60 }, (_, i) => `M${i}`);
  const many = async (needed: readonly string[]) => {
    const universe = MANY.map((name) => ({ name, szDecimals: 1, maxLeverage: 20, marginTableId: 20 }));
    const all = await following(MANY, [], (body) =>
      body.type === 'metaAndAssetCtxs' ? [{ universe, marginTables: [] }, MANY.map(() => OWN_CTXS[0])] : undefined,
    );
    all.reader.followBooks(needed);
    all.last().onclose?.();
    await vi.advanceTimersByTimeAsync(1_000);
    all.last().open();
    return { ...all, sent: () => all.last().subscribed() };
  };

  // Catches: the first people after a start being told for seven seconds that a market has no live price, because the book they need stands behind all that
  // the start itself asks for (27 Dec 2026).
  it('go before all that a start still has to ask for, and an exchange that confirms nothing gets everything too', async () => {
    const { last, reader, sent } = await many(['M0']);
    const before = sent().length;
    expect(before).toBeLessThan(40);
    reader.followBooks(['M0', 'M59']);
    last().confirms(1);
    expect(sent().slice(before)).toEqual(['subscribe l2:M59']);
    expect(sent().filter((said) => said.startsWith('subscribe trades'))).toEqual([]);

    for (let s = 0; s < 14; s += 1) {
      await vi.advanceTimersByTimeAsync(1_000);
      last().say('l2', { u: change('M0', [[], []], [[], []]) });
    }
    expect(sent().filter((said) => said.startsWith('subscribe trades'))).toHaveLength(60);
  });

  // Catches: eight people who wait for a book behind 25 messages that were never answered, because now and then another answer comes (27 Dec 2026).
  it('do not wait for messages that are never answered, however slowly the others are', async () => {
    const { last, reader, sent } = await many(['M0']);
    const eight = MANY.slice(20, 28);
    reader.followBooks(['M0', ...eight]);
    for (let quarter = 1; quarter <= 8; quarter += 1) {
      await vi.advanceTimersByTimeAsync(250);
      if (quarter % 3 === 0) last().confirms(1);
    }
    expect(sent()).toEqual(expect.arrayContaining(eight.map((name) => `subscribe l2:${name}`)));
  });
});

// Catches: markets whose trades and charts stand still for hours beside a moving price, because the exchange refused a part of a start: it still counted
// the line before, and nobody asked for that part again (29 Dec 2026, 28 of 514).
describe('what the exchange refuses', () => {
  const NAMES = Array.from({ length: 40 }, (_, at) => `M${at}`);
  const answers: Answers = (body) =>
    body.type === 'metaAndAssetCtxs' && body.dex !== 'xyz'
      ? [
          { universe: NAMES.map((name) => ({ name, szDecimals: 1, maxLeverage: 3, marginTableId: 3 })), marginTables: [] },
          NAMES.map(() => OWN_CTXS[0]),
        ]
      : body.type === 'candleSnapshot'
        ? []
        : listings(body);
  const LAST = NAMES.slice(12);

  /** Answers in turn, and says of what it refuses only that it did. Returns what it refused. */
  const turns = (socket: FakeSocket, open: Set<string>, most: () => number) => {
    let at = 0;
    const refused: string[] = [];
    const run = () => {
      const said = socket.sent.filter(({ method }) => method !== 'ping');
      for (; at < said.length; at += 1) {
        const { method, subscription } = said[at]!;
        const key = JSON.stringify(subscription);
        if (method === 'unsubscribe' ? !open.has(key) : open.has(key)) socket.say('error', `Already ${method}d: ${key}`);
        else if (method === 'subscribe' && open.size >= most()) {
          refused.push(`${subscription?.type}:${subscription?.coin ?? ''}`);
          socket.say('error', 'Cannot subscribe to more than 1000 channels.');
        } else {
          if (method === 'subscribe') open.add(key);
          else open.delete(key);
          socket.say('subscriptionResponse', { method, subscription });
        }
      }
    };
    return { run, refused };
  };

  const started = async () => {
    const all = await following(NAMES, [], answers);
    all.reader.followBooks(['M0']);
    const open = new Set<string>();
    const state = { most: 0 };
    const exchange = turns(all.last(), open, () => state.most);
    const pass = async (seconds: number) => {
      for (let quarter = 0; quarter < seconds * 4; quarter += 1) {
        await vi.advanceTimersByTimeAsync(250);
        exchange.run();
        if (quarter % 4 === 0) all.last().say('l2', book('M0', [['99.0', String(1 + (quarter % 8))]], [['101.0', '1.0']]));
        if (quarter % 40 === 0) all.last().say('assetCtxs', { dex: '', ctxs: NAMES.map(() => OWN_CTXS[0]) });
      }
    };
    return { ...all, open, state, pass, refused: exchange.refused };
  };
  const tradesOf = (open: Set<string>) => [...open].filter((key) => key.includes('"trades"')).length;

  it('is asked for again until it is there, and its trades are passed on from then on', async () => {
    const { last, heard, pass, open, state, refused, warned, sockets } = await started();
    // two lists of prices, the book that is needed, 40 own prices, and the first 12 markets' trades
    state.most = 55;
    await pass(8);
    expect(tradesOf(open)).toBe(12);
    expect(refused).toEqual(LAST.map((name) => `trades:${name}`));

    state.most = 1_000;
    await pass(6);
    expect(tradesOf(open)).toBe(40);
    expect(refused).toHaveLength(28);
    expect(sockets).toHaveLength(1);
    expect(warned.filter((said) => said.includes('without an answer, asked for again: trades:M12'))).toHaveLength(1);
    heard();
    last().say('trades', [trade('M39', 1, Date.now())]);
    expect(heard()).toEqual(['trades M39 1:buy']);

    // and what it took is left alone
    const before = last().sent.filter(({ method }) => method !== 'ping').length;
    await pass(40);
    expect(last().sent.filter(({ method }) => method !== 'ping')).toHaveLength(before);
  });

  it('is asked for less and less often while it stays refused', async () => {
    const { pass, state, refused, open } = await started();
    state.most = 82;
    await pass(300);
    const times = refused.filter((said) => said === 'trades:M39').length;
    expect(times).toBeGreaterThanOrEqual(5);
    expect(times).toBeLessThanOrEqual(9);
    state.most = 1_000;
    await pass(75);
    expect(tradesOf(open)).toBe(40);
  });

  it('leaves its chart to be read from the exchange, and the chart lives from its own trades only once they come', async () => {
    const { pass, state, calls, reader } = await started();
    const read = (coin: string) =>
      calls.filter(({ body }) => body.type === 'candleSnapshot' && (body.req as { coin: string }).coin === coin).length;
    const look = async (coin: string) =>
      void (await reader.candles({ coin, interval: '1m', startMs: Date.now() - 3_600_000, endMs: Date.now() }).catch(() => null));
    state.most = 55;
    await pass(5);
    const reads = async (coin: string) => {
      const before = read(coin);
      for (let times = 0; times < 4; times += 1) {
        void look(coin);
        await pass(16);
      }
      return read(coin) - before;
    };
    const [refused, heard] = [await reads('M39'), await reads('M1')];
    expect(heard).toBe(1);
    expect(refused).toBeGreaterThan(1);
    state.most = 1_000;
    await pass(75);
    await look('M39');
    expect(await reads('M39')).toBe(0);
  });

  it('is not asked for again when what it brings comes although the answer was lost', async () => {
    const { last, sockets } = await following(['BTC']);
    real(last());
    const asked = () =>
      last()
        .subscribed()
        .filter((said) => /trades|activeAssetCtx/.test(said));
    const once = ['subscribe activeAssetCtx:BTC', 'subscribe trades:BTC'];
    expect(asked()).toEqual(once);
    await vi.advanceTimersByTimeAsync(1_000);
    last().onclose?.();
    await vi.advanceTimersByTimeAsync(2_000);
    last().open();
    expect(sockets).toHaveLength(2);
    last().say('activeAssetCtx', { coin: 'BTC', ctx: OWN_CTXS[0] });
    last().say('trades', [trade('BTC', 7, Date.now())]);
    for (let s = 0; s < 14; s += 1) {
      await vi.advanceTimersByTimeAsync(1_000);
      last().say('l2', book('BTC', [['99.0', String(s + 1)]], [['101.0', '1.0']]));
    }
    expect(asked()).toEqual(once);
  });
});

// After a cut the line can lead to another server of the exchange, which may be a moment behind.
describe('a book older than the last one', () => {
  const quiet = (time: number) => book('BTC', [['99.0', '1.0']], [['101.0', '1.0']], time);
  const QUIET = 'book BTC 99.0x1.0 | 101.0x1.0';
  const cut = async () => {
    const all = await following(['BTC']);
    all.last().say('l2', quiet(START + 500));
    all.heard();
    all.last().onclose?.();
    await vi.advanceTimersByTimeAsync(1_000);
    all.last().open();
    all.heard();
    return all;
  };

  // Catches: the book of before a cut passed on as the first one after it, and the newer one never told because no step of it moved.
  it('is not passed on after a cut, and the change that makes it the newest is, also when nothing in it moved', async () => {
    const { last, heard } = await cut();
    last().say('l2', quiet(START + 499));
    expect(heard()).toEqual([]);
    last().say('l2', { u: change('BTC', [[], []], [[], []], START + 501) });
    expect(heard()).toEqual([QUIET]);
    last().say('l2', { u: change('BTC', [[], []], [[], []], START + 502) });
    expect(heard()).toEqual([]);
  });

  // Catches: a market nobody trades in just then, away for a minute until its book is read again.
  it('is asked for again after a second when nothing newer follows', async () => {
    const { last, heard } = await cut();
    last().say('l2', quiet(START + 499));
    const before = last().subscribed().length;
    await vi.advanceTimersByTimeAsync(2_000);
    expect(last().subscribed().slice(before)).toEqual(['unsubscribe l2:BTC', 'subscribe l2:BTC']);
    last().say('l2', quiet(Date.now()));
    expect(heard()).toEqual([QUIET]);
  });

  // Catches: one book with a time far ahead, after which none is new enough and the market is away for good.
  it('does not keep a market away for good when a single book had a time far ahead', async () => {
    const { last, heard, sockets } = await following(['BTC']);
    last().say('l2', quiet(START + 365 * 86_400_000));
    await vi.advanceTimersByTimeAsync(61_000);
    for (const tried = sockets.length; sockets.length === tried;) await vi.advanceTimersByTimeAsync(500);
    last().open();
    heard();
    last().say('l2', quiet(Date.now()));
    expect(heard()).toEqual([QUIET]);
  });

  // Catches: the offers of one book taken for new ones, because the same book came again after a cut. Until then only its time had changed, or our own
  // clock is so slow that every book is from later than it knows.
  it.each([1_000, 120_000])('says after a cut that it is the book of before once more: %s ms ahead of our clock', async (ahead) => {
    const { last, sockets, books } = await following(['BTC']);
    const at = START + ahead;
    const again = async () => {
      last().onclose?.();
      for (const tried = sockets.length; sockets.length === tried;) await vi.advanceTimersByTimeAsync(500);
      last().open();
    };
    last().say('l2', quiet(at));
    last().say('l2', quiet(at + 500));
    await again();
    last().say('l2', quiet(at + 500));
    await again();
    last().say('l2', quiet(at + 501));
    expect(books.map((one) => one.again === true)).toEqual([false, true, false]);
  });

  // Catches: a right book turned away for a day, because the one before it was dated that far ahead.
  it('takes the next book although the last one was dated a day ahead', async () => {
    const { last, heard } = await following(['BTC', 'ETH']);
    real(last());
    last().say('l2', quiet(START + 86_400_000));
    for (let s = 0; s < 61; s += 1) {
      await vi.advanceTimersByTimeAsync(1_000);
      last().say('l2', book('ETH', [['9.0', String(s + 1)]], [['11.0', '1.0']]));
      last().say('assetCtxs', { dex: '', ctxs: OWN_CTXS.map((one) => ({ ...one, markPx: `10.${s}` })) });
    }
    heard();
    last().say('l2', book('BTC', [['90.0', '1.0']], [['91.0', '1.0']], Date.now()));
    expect(heard().filter((one) => one.startsWith('book'))).toEqual(['book BTC 90.0x1.0 | 91.0x1.0']);
  });

  // Catches: a late book put in the place of the newer one, and the next change made on it.
  it('leaves the newer one in its place', async () => {
    const { last, heard } = await following(['BTC']);
    last().say('l2', quiet(START + 500));
    last().say('l2', book('BTC', [['90.0', '1.0']], [['91.0', '1.0']], START + 499));
    last().say('l2', { u: change('BTC', [[], []], [[{ p: '99.5', s: '2.0' }], []], START + 501) });
    expect(heard()).toEqual([QUIET, 'book BTC 99.5x2.0 99.0x1.0 | 101.0x1.0']);
  });
});

// Catches: what a stock or gold charges lost on the way, so that a trade there is charged as one in Bitcoin.
it('lists each market with the exchange’s own words for what it charges', async () => {
  const { reader } = await following(['BTC'], ['xyz']);
  const markets = await reader.markets();
  expect(markets.find((m) => m.coin === 'xyz:TSLA')).toMatchObject({ deployerFeeScale: '1.0', growthMode: 'enabled' });
  expect(markets.find((m) => m.coin === 'BTC')).toMatchObject({ deployerFeeScale: null, growthMode: null });
});

// Catches: every open desk spending reads of its own on the book far from the price, and one market's book shown as another's.
it('the book in wide steps is one read for everybody who looks within five seconds', async () => {
  let coin = 'BTC';
  const asked: unknown[] = [];
  const { reader } = await following(['BTC'], [], (body) => {
    if (body.type !== 'l2Book') return listings(body);
    asked.push([body.coin, body.nSigFigs]);
    return book(coin, [['99.0', '40.0']], [['100.0', '7.0']], START).s;
  });
  const look = (figures: 3 | 4 = 3) => reader.wideBook({ coin: 'BTC', figures });
  const [one, two] = await Promise.all([look(), look()]);
  expect(one).toEqual({ coin: 'BTC', timeMs: START, bids: [{ px: '99.0', sz: '40.0' }], asks: [{ px: '100.0', sz: '7.0' }] });
  expect(two).toBe(one);
  await look(4);
  await vi.advanceTimersByTimeAsync(4_999);
  await look();
  expect(asked).toEqual([
    ['BTC', 3],
    ['BTC', 4],
  ]);
  await vi.advanceTimersByTimeAsync(1);
  coin = 'ETH';
  await expect(look()).rejects.toMatchObject({ code: 'down' });
  coin = 'BTC';
  await expect(look()).resolves.toMatchObject({ coin: 'BTC' });
  expect(asked).toHaveLength(4);
});

/** The exchange's own bars of BTC, made from every trade there was. A bar without a trade stands at the last price once a trade follows. */
class Bars {
  private readonly made: { readonly at: number; readonly px: number; readonly sz: number }[] = [];
  static readonly MS: Record<string, number> = {
    '1m': 60_000,
    '5m': 300_000,
    '30m': 1_800_000,
    '1h': 3_600_000,
    '4h': 14_400_000,
    '1d': 86_400_000,
    '1w': 604_800_000,
  };
  static readonly MONDAY = 345_600_000;

  /** Its place in the row of trades is its id. */
  trade(at: number): { readonly [key: string]: unknown } {
    const id = this.made.length;
    const px = 100 + ((id * 37) % 23);
    this.made.push({ at, px, sz: 1 + (id % 3) });
    return { ...trade('BTC', id, at), px: `${px}.0`, sz: `${1 + (id % 3)}` };
  }
  of(interval: string, fromMs: number, toMs: number): { t: number; o: string; h: string; l: string; c: string; v: string }[] {
    const ms = Bars.MS[interval]!;
    const from = interval === '1w' ? Bars.MONDAY : 0;
    const bars: { t: number; o: number; h: number; l: number; c: number; v: number }[] = [];
    for (const { at, px, sz } of this.made) {
      const t = Math.floor((at - from) / ms) * ms + from;
      const last = bars.at(-1);
      if (last?.t === t) Object.assign(last, { h: Math.max(last.h, px), l: Math.min(last.l, px), c: px, v: last.v + sz });
      else {
        for (let flat = (last?.t ?? t) + ms; last && flat < t; flat += ms)
          bars.push({ t: flat, o: last.c, h: last.c, l: last.c, c: last.c, v: 0 });
        bars.push({ t, o: px, h: px, l: px, c: px, v: sz });
      }
    }
    return bars
      .filter(({ t }) => t >= fromMs && t <= toMs)
      .map(({ t, o, h, l, c, v }) => ({ t, o: `${o}.0`, h: `${h}.0`, l: `${l}.0`, c: `${c}.0`, v: String(v) }));
  }
}

// Catches: an open chart read again at every look, which spent what all charts share (ten people stepping through 310 charts saw
// 31), and a hole or a doubled volume after a break or a restart. No type or schema sees either, and play money's funding reads the same bars.
it('an open chart is read once, and one read puts every timeframe right after a break and after a restart', async () => {
  const bars = new Bars();
  for (let at = START - 40 * 86_400_000; at < START; at += 1_333_000) bars.trade(at);
  const asked: string[] = [];
  const answers: Answers = (body) => {
    if (body.type !== 'candleSnapshot') return listings(body);
    const { interval, startTime, endTime } = body.req as { interval: string; startTime: number; endTime: number };
    asked.push(interval === '1m' && endTime - startTime >= 4_800 * 60_000 ? 'the past for a search' : interval);
    return bars.of(interval in Bars.MS ? interval : '1d', startTime, endTime);
  };
  const file = new Map<string, KeptChart>();
  const kept: KeptCandles = {
    load: () => [...file.values()],
    save: (charts) => {
      for (const chart of charts) {
        const rows = new Map([...(file.get(`${chart.coin} ${chart.interval}`)?.rows ?? []), ...chart.rows].map((row) => [row.openMs, row]));
        file.set(`${chart.coin} ${chart.interval}`, { ...chart, rows: [...rows.values()].filter((row) => row.openMs >= chart.fromMs) });
      }
    },
  };
  const live = () => following(['BTC'], [], answers, kept);
  let now = await live();
  const pass = async (seconds: number) => {
    for (let second = 0; second < seconds; second += 1) {
      await vi.advanceTimersByTimeAsync(second === 0 ? 1_400 : 1_000);
      const socket = now.last();
      if (!socket.closed && socket.sent.length === 0) socket.open();
      socket.say('l2', book('BTC', [['99.0', String(1 + (second % 2))]], [['101.0', '1.0']]));
      socket.say('assetCtxs', { dex: '', ctxs: OWN_CTXS });
      if (second % 7 === 0) socket.say('trades', [bars.trade(Date.now())]);
    }
  };
  const every = async () => {
    for (const [interval, ms] of Object.entries(Bars.MS)) {
      const startMs = Date.now() - 200 * ms;
      const rows = await now.reader.candles({ coin: 'BTC', interval, startMs, endMs: Date.now() });
      const real = bars
        .of(interval, startMs, Date.now())
        .map((r): RealCandle => ({ openMs: r.t, open: r.o, high: r.h, low: r.l, close: r.c, volume: r.v }));
      expect(rows.map((row) => ({ ...row, volume: row.volume.replace(/\.0+$/, '') }))).toEqual(real);
    }
  };
  await pass(90);
  await every();
  asked.length = 0;
  await pass(600);
  await every();
  expect(asked).toEqual([]);

  now.last().onclose?.();
  bars.trade(Date.now());
  await pass(60);
  await every();
  expect(asked).toEqual(['1m']);

  now.reader.close();
  bars.trade(Date.now());
  await vi.advanceTimersByTimeAsync(400_000);
  asked.length = 0;
  now = await live();
  await pass(60);
  await every();
  // the past that searches go through isn't kept in the file, so it is read once more
  expect(asked).toEqual(['the past for a search', '1m']);
});

// Catches: fastAssetCtxs inventing an oracle price before assetCtxs arrives, dropping live list prices when a packed frame is unreadable, or failing to move mark prices between 20s assetCtxs ticks; types and schemas do not exercise delta merging or raw-DEFLATE fallback.
it('fastAssetCtxs updates mark prices between assetCtxs ticks without inventing oracle prices, and falls back on bad frames', async () => {
  const { last, heard, warned } = await following(['BTC', 'ETH']);
  // Before assetCtxs supplies a real oracle price, fastAssetCtxs must not emit an invented price.
  last().say('fastAssetCtxs', pack({ BTC: { markPx: '100.5', midPx: '100.4' } }));
  expect(heard()).toEqual([]);

  real(last());
  expect(heard()).toEqual([...REAL, 'prices ETH 10.0']);

  // A delta with only midPx or a zero mark is ignored; a positive markPx moves only the changed coin immediately.
  last().say('fastAssetCtxs', pack({ BTC: { midPx: '101.0' }, ETH: { markPx: '0' } }));
  expect(heard()).toEqual([]);
  last().say('fastAssetCtxs', pack({ BTC: { markPx: '101.5' }, OTHER: { markPx: '9.9' } }));
  expect(heard()).toEqual(['prices BTC 101.5']);

  // An unreadable fastAssetCtxs frame unsubscribes fastAssetCtxs and keeps assetCtxs flowing without taking coins away.
  const before = last().subscribed().length;
  last().say('fastAssetCtxs', 'not-valid-deflate');
  expect(heard()).toEqual([]);
  expect(warned.some((w) => w.includes('fast prices'))).toBe(true);
  expect(last().subscribed().slice(before)).toEqual(['unsubscribe fastAssetCtxs:']);
  last().say('assetCtxs', { dex: '', ctxs: OWN_CTXS });
  expect(heard()).toEqual(['prices BTC 100.0']);
});
