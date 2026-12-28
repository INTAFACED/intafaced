import { deflateRawSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeSocket, OWN_CTXS, fakeFetch, listings, type Answers } from './fake-exchange.testkit.js';
import { MarketReader, type KeptCandles, type KeptChart, type RealCandle } from './index.js';

const START = 1_797_960_000_000;

const book = (coin: string, bids: [string, string][], asks: [string, string][], time = Date.now() - 1) => ({
  s: { coin, time, levels: [bids, asks].map((side) => side.map(([px, sz]) => ({ px, sz, n: 1 }))) },
});
type Rows = { p: string; s: string }[];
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
      onBook: (b) =>
        said.push(`book ${b.coin} ${b.bids.map((l) => `${l.px}x${l.sz}`).join(' ')} | ${b.asks.map((l) => `${l.px}x${l.sz}`).join(' ')}`),
      onTrades: (coin, trades) => said.push(`trades ${coin} ${trades.map((t) => `${t.id}:${t.takerSide}`).join(' ')}`),
      onMissedTrades: (coin, trades) => said.push(`missed ${[coin, ...trades.map((t) => t.id)].join(' ')}`),
      onPrices: (p) => said.push(`prices ${p.coin} ${p.mark}`),
      onAway: (names) => said.push(`away ${names.join(' ')}`),
    },
  });
  reader.watch(coins);
  await vi.advanceTimersByTimeAsync(0);
  const last = () => sockets.at(-1)!;
  last().open();
  /** With the trades that were missed while a coin was away. */
  const heardAll = () => said.splice(0);
  const heard = () => heardAll().filter((one) => !one.startsWith('missed'));
  return { reader, sockets, last, heard, heardAll, warned, calls };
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

describe('the price is away', () => {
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
    // On its own price the stops of a market are judged: it comes before its trades.
    const [own, trades] = ['activeAssetCtx', 'trades'].map((type) => sent().indexOf(`subscribe ${type}:M0`));
    expect([own, trades]).toEqual([sent().indexOf('subscribe l2:M0') + 1, own! + 1]);
    reader.followBooks(['M0', 'M59']);
    last().confirms(1);
    expect(sent().slice(before)).toEqual(['subscribe l2:M59']);
    last().confirms(2);
    expect(sent().slice(before + 1)).toEqual(['subscribe activeAssetCtx:M59', 'subscribe trades:M59']);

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

describe('the trades after a cut', () => {
  const cut = async () => {
    const all = await following(['BTC', 'ETH']);
    const { last, reader, heardAll } = all;
    reader.followBooks(['BTC']);
    real(last());
    await vi.advanceTimersByTimeAsync(5_000);
    last().say('trades', [trade('BTC', 2, START + 4_000), trade('BTC', 1, START + 3_000)]);
    // Whoever looks hears of each market once that its trades come, also of one in which nobody trades.
    expect(heardAll()).toEqual([...REAL, 'missed BTC', 'prices ETH 10.0', 'missed ETH', 'trades BTC 1:buy 2:buy']);
    last().onclose?.();
    await vi.advanceTimersByTimeAsync(1_000);
    last().open();
    expect(heardAll()).toEqual(['away BTC ETH']);
    return all;
  };
  /** The last ones the exchange has: from before the reader listened, one it missed then, those it passed on, two of the cut and a new one. */
  const lastOnes = () => [
    trade('BTC', 5, Date.now() + 5, 'A'),
    trade('BTC', 4, START + 5_600),
    trade('BTC', 3, START + 5_300),
    trade('BTC', 2, START + 4_000),
    trade('BTC', 1, START + 3_000),
    trade('BTC', 8, START + 3_500),
    trade('BTC', 9, START - 1),
  ];

  // Catches: a hole in the last trades of a market after each cut, and one in which nobody trades called late until somebody does.
  it('begin with those that were missed, each once and marked as such, and then come as ever', async () => {
    const { last, heardAll } = await cut();
    last().say('l2', book('BTC', [['99.0', '1.0']], [['101.0', '1.0']]));
    last().say('assetCtxs', { dex: '', ctxs: OWN_CTXS });
    expect(heardAll()).toEqual(['book BTC 99.0x1.0 | 101.0x1.0', 'prices BTC 100.0', 'prices ETH 10.0']);
    // The fifth was made after the line opened again, and yet before the book was back.
    last().say('trades', lastOnes());
    expect(heardAll()).toEqual(['missed BTC 3 4 5']);
    last().say('trades', lastOnes());
    last().say('trades', [trade('BTC', 6, Date.now() + 6)]);
    expect(heardAll()).toEqual(['trades BTC 6:buy']);
  });

  // Catches: an order filled on a trade from before the price was back, and a last price shown while the market is still away.
  it('wait for the price and the book, and what came until then is only shown', async () => {
    const { last, heardAll } = await cut();
    last().say('trades', lastOnes());
    last().say('assetCtxs', { dex: '', ctxs: OWN_CTXS });
    expect(heardAll()).toEqual(['prices BTC 100.0', 'prices ETH 10.0']);
    last().say('trades', [trade('BTC', 6, Date.now() + 6)]);
    expect(heardAll()).toEqual([]);
    real(last());
    expect(heardAll()).toEqual(['missed ETH', REAL[0], 'missed BTC 3 4 5 6']);
  });

  // Catches: trades told as live over a book that is older than one the market has already had.
  it('wait for a book that is not older than the last one', async () => {
    const { last, heardAll } = await cut();
    last().confirms();
    last().say('assetCtxs', { dex: '', ctxs: OWN_CTXS });
    last().say('l2', book('BTC', [['99.0', '1.0']], [['101.0', '1.0']], START - 2));
    last().say('trades', lastOnes());
    expect(heardAll()).toEqual(['prices BTC 100.0', 'prices ETH 10.0', 'missed ETH']);
    last().say('l2', { u: change('BTC', [[], []], [[], []]) });
    expect(heardAll()).toEqual(['book BTC 99.0x1.0 | 101.0x1.0', 'missed BTC 3 4 5']);
  });

  // Catches: the trades that a market made while its book was read again lost for everybody who looks at them.
  it('and those made while one market alone was away are told too', async () => {
    const { last, heardAll } = await cut();
    real(last());
    heardAll();
    last().say('l2', { u: change('BTC', [[7], []], [[], []]) });
    last().say('trades', [trade('BTC', 7, Date.now() + 7)]);
    expect(heardAll()).toEqual(['away BTC']);
    real(last());
    expect(heardAll()).toEqual([...REAL, 'missed BTC 7']);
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

  // Catches: a late book put in the place of the newer one, and the next change made on it.
  it('leaves the newer one in its place', async () => {
    const { last, heard } = await following(['BTC']);
    last().say('l2', quiet(START + 500));
    last().say('l2', book('BTC', [['90.0', '1.0']], [['91.0', '1.0']], START + 499));
    last().say('l2', { u: change('BTC', [[], []], [[{ p: '99.5', s: '2.0' }], []], START + 501) });
    expect(heard()).toEqual([QUIET, 'book BTC 99.5x2.0 99.0x1.0 | 101.0x1.0']);
  });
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
  const pack = (payload: unknown) => deflateRawSync(JSON.stringify(payload)).toString('base64');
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
