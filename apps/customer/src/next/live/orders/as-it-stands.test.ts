/** What is told of an order whose answer came late, for as long as it stands there: how the order stands now, and never how it stood then. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { VenueOrder } from '../../../features/trade/plain';
import type { Draft, Told } from '../../plug';
import { LOADING, type Store } from '../store';
import { wordsNow, type Lists } from './as-it-stands';
import type { Orders } from './engine';
import { exchange, type Exchange } from './exchange.testkit';
import { toldWords } from './holds';

const BTC = 'BTC-PERP';
const draft: Draft = {
  do: 'open',
  market: BTC,
  side: 'long',
  kind: 'limit',
  price: '45000',
  size: { in: 'base', amount: '0.4' },
  stop: 'none',
  target: 'none',
};

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-25T04:00:00Z') });
  vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The exchange's two lists as the page read them last. */
function lists(x: Exchange) {
  let now: Lists = { open: LOADING, placed: LOADING };
  const watchers = new Set<() => void>();
  const store: Store<Lists> = { read: () => now, watch: (tell) => (watchers.add(tell), () => void watchers.delete(tell)) };
  const over = new Map<string, VenueOrder>();
  const put = (next: Partial<Lists>) => {
    now = { ...now, ...next };
    for (const tell of watchers) tell();
  };
  return {
    store,
    put,
    /** Both are read. `ended`: what the second one says of an order that is over. */
    read(ended?: VenueOrder) {
      if (ended) over.set(ended.venueClientOrderId!, ended);
      const placed = [...over.values()].map((order) => ({ order, placedAt: new Date(Date.now()).toISOString() }));
      put({ open: { value: x.resting(), at: Date.now() }, placed: { value: placed, at: Date.now() } });
    },
  };
}
const said = (list: Orders['became']): readonly string[] => {
  const now = list.read();
  return 'value' in now ? now.value.map((one: Told) => one.words) : [now.is];
};
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
async function press(tab: Orders) {
  const asked = tab.review(draft);
  await pass(5_000);
  const made = await asked;
  if ('refused' in made) return made;
  const out = tab.send(made);
  await pass(20_000);
  return out;
}
/** An order that waits at 45,000 and whose answer got lost, told of ten seconds after it came. */
async function late() {
  const x = exchange();
  const own = lists(x);
  const tab = x.tab({ lists: own.store });
  const stop = tab.start();
  x.faults.set(BTC, 'cut after');
  expect(await press(tab)).toMatchObject({ result: 'unanswered' });
  x.faults.clear();
  await pass(10_000);
  own.read();
  const [order] = x.resting(BTC);
  return { x, own, tab, stop, order: order!, id: order!.venueClientOrderId! };
}
const RESTS = 'Your order did reach the exchange and rests there: 0.4 BTC at 45,000.';
const CANCELLED = 'Your order did reach the exchange and was cancelled: 0.4 BTC at 45,000. Nothing was bought.';

// Catches: "Your order did reach the exchange and rests there: 3 SOL at 52", on Home and behind its "See", for an order that was cancelled since.
it('says that an order was cancelled as soon as the list of the exchange does, and never again that it rests', async () => {
  const { x, own, tab, stop, order } = await late();
  expect([said(tab.became), said(tab.told)]).toEqual([[RESTS], [RESTS]]);
  const drawn = vi.fn();
  const quiet = tab.became.watch(drawn);
  // on the phone, or at the exchange itself
  const other = x.device();
  const asked = other.review({ do: 'cancel', orders: [order.venueClientOrderId!] });
  await pass(5_000);
  const made = await asked;
  if ('refused' in made) throw new Error(made.words);
  void other.send(made);
  await pass(10_000);
  expect(x.resting(BTC)).toEqual([]);
  own.read();
  expect(drawn).toHaveBeenCalled();
  const gone = 'Your order did reach the exchange: 0.4 BTC at 45,000. It no longer waits there. How it ended is being checked.';
  expect([said(tab.became), said(tab.told)]).toEqual([[gone], [gone]]);
  own.read({ ...order, status: 'canceled' });
  expect([said(tab.became), said(tab.told)]).toEqual([[CANCELLED], [CANCELLED]]);

  // the next one of the same kind is told so as well, and not that this one still rests
  expect(await press(tab)).toMatchObject({ words: expect.stringContaining(CANCELLED) });
  quiet();
  stop();
});

it.each<[string, (x: Exchange, id: string) => void, Partial<VenueOrder> | null, string]>([
  [
    'the exchange reduced a closing order while its trades could not be read',
    (x, id) =>
      x.orders.set(id, {
        ...x.orders.get(id)!,
        reduceOnly: true,
        status: 'partially_filled',
        filled: '0.1',
        remaining: '0.3',
        fillUnverified: true,
      }),
    null,
    "Your order did reach the exchange and still waits there. How much of it was filled isn't known yet.",
  ],
  [
    'part of it filled',
    (x, id) => x.fill(id, '0.1'),
    null,
    'Your order did reach the exchange: bought 0.1 of 0.4 BTC at 45,000. The rest still waits there.',
  ],
  [
    'all of it filled',
    (x, id) => x.fill(id, '0.4'),
    { status: 'filled', filled: '0.4', averagePrice: '45000' },
    'Your order did reach the exchange: bought 0.4 of 0.4 BTC at 45,000.',
  ],
  // Catches: "at 61.254087998320532217" on Home (seen on the beta).
  [
    'all of it filled, at an average with eighteen decimals',
    (x, id) => x.fill(id, '0.4'),
    { status: 'filled', filled: '0.4', averagePrice: '61.254087998320532217' },
    'Your order did reach the exchange: bought 0.4 of 0.4 BTC at 61.2541.',
  ],
  [
    'all of it filled, at an average far below one',
    (x, id) => x.fill(id, '0.4'),
    { status: 'filled', filled: '0.4', averagePrice: '0.003896127943' },
    'Your order did reach the exchange: bought 0.4 of 0.4 BTC at 0.00389613.',
  ],
  [
    'a part filled before the rest was cancelled',
    (x, id) => x.fill(id, '0.4'),
    { status: 'canceled', filled: '0.1', averagePrice: '45000' },
    'Your order did reach the exchange: bought 0.1 of 0.4 BTC at 45,000. The rest was cancelled.',
  ],
])('tells how it stands now: %s', async (_name, happens, ended, says) => {
  const { x, own, tab, stop, order, id } = await late();
  happens(x, id);
  // the list of the newest orders has every order in it, also one that waits
  own.read(ended ? { ...order, ...ended } : x.resting(BTC)[0]);
  expect(said(tab.became)).toEqual([says]);
  stop();
});

// Catches: "at 61.254087998320532217" on Home, from a sentence that was kept before averages had six figures.
it('shortens an average in words that were kept long ago, and leaves every other figure alone', () => {
  const words = 'Your order did reach the exchange: bought 1,381.39 of 1,381.39 SOL at 61.254087998320532217.';
  const told = { market: 'SOL-PERP', since: 0, at: 0, reached: true, words, review: 'r' } as unknown as Parameters<typeof toldWords>[0];
  expect(toldWords(told)).toBe('Your order did reach the exchange: bought 1,381.39 of 1,381.39 SOL at 61.2541.');
  const small = 'Your order did reach the exchange: 1,000 kPEPE at 0.0038961.';
  expect(toldWords({ ...told, words: small })).toBe(small);
});

// Catches: "rests there" from a memory of hours ago, on a page that hasn't read the account yet, or can't.
it('says that it is being checked while the list of the exchange isn’t there', async () => {
  const { x, stop } = await late();
  stop();
  await pass(3_600_000);
  const checked = 'Your order did reach the exchange: 0.4 BTC at 45,000. How it stands now is being checked.';
  const fresh = lists(x);
  const reloaded = x.tab({ lists: fresh.store });
  const end = reloaded.start();
  expect(said(reloaded.became)).toEqual([checked]);
  fresh.read();
  expect(said(reloaded.became)).toEqual([RESTS]);
  // the connection is gone: what was read before is no answer about now
  fresh.put({ open: { value: x.resting(), at: Date.now(), late: true } });
  expect(said(reloaded.became)).toEqual([checked]);
  end();
});

// Catches: "bought 26,718 of 270,000" without a word about the rest, for good, because a part had filled before the answer came.
it('goes on following an order of which a part had filled before its answer came', async () => {
  const x = exchange();
  const own = lists(x);
  const tab = x.tab({ lists: own.store });
  x.faults.set(BTC, 'cut after');
  expect(await press(tab)).toMatchObject({ result: 'unanswered' });
  const [order] = x.resting(BTC);
  x.fill(order!.venueClientOrderId!, '0.1');
  x.faults.clear();
  const stop = tab.start();
  await pass(10_000);
  const [part] = x.resting(BTC);
  own.read(part);
  const bought = (much: string, rest: string) =>
    `Your order did reach the exchange: bought ${much} of 0.4 BTC at 45,000. The rest ${rest}.`;
  expect(said(tab.became)).toEqual([bought('0.1', 'still waits there')]);
  x.fill(part!.venueClientOrderId!, '0.1');
  own.read(x.resting(BTC)[0]);
  expect(said(tab.became)).toEqual([bought('0.2', 'still waits there')]);
  own.put({ open: { value: [], at: Date.now() } });
  own.put({
    placed: { value: [{ order: { ...part!, filled: '0.2', status: 'canceled' }, placedAt: new Date().toISOString() }], at: Date.now() },
  });
  expect(said(tab.became)).toEqual([bought('0.2', 'was cancelled')]);
  stop();
});

// Catches: "it no longer waits there" from a list that set out before the order was there, and a check without an end for somebody who trades a lot.
it('believes that it is gone only from a list that is newer than the answer', () => {
  const [at, since] = [Date.now(), Date.now() - 20_000];
  const order = { id: '0xone', side: 'buy', amount: '3', price: '52', unsent: 'Your resting SOL order stays.' } as const;
  const told: Parameters<typeof wordsNow>[0] = {
    review: 'r',
    market: 'SOL-PERP',
    does: 'open',
    since,
    at,
    words: 'As answered.',
    reached: true,
    said: [],
    order,
  };
  const words = (after: number, placed: Lists['placed']) => wordsNow(told, { open: { value: [], at: at + after }, placed });
  const none = { value: [], at };
  expect(words(1_000, none)).toBe('As answered.');
  const gone = 'Your order did reach the exchange: 3 SOL at 52. It no longer waits there.';
  expect(words(6_000, none)).toBe(`${gone} How it ended is being checked. Your resting SOL order stays.`);
  // a hundred newer ones stand on that list, so it will never say
  const newer = Array.from({ length: 100 }, () => ({
    order: { venueClientOrderId: '0xother', venueOrderId: '1', status: 'filled' } as VenueOrder,
    placedAt: new Date(at).toISOString(),
  }));
  expect(words(6_000, { value: newer, at })).toBe(`${gone} Your resting SOL order stays.`);
});

// Catches: "was cancelled" for an order whose price was changed: the exchange keeps its name for the new one and calls the old one over.
it('follows an order that was changed, and tells its price of now', async () => {
  const { x, own, tab, stop, order } = await late();
  const changed = { ...order, venueOrderId: 'other', price: '44000' };
  own.read({ ...order, status: 'canceled' });
  own.put({ open: { value: [changed], at: Date.now() } });
  expect(said(tab.became)).toEqual(['Your order did reach the exchange and rests there: 0.4 BTC at 44,000.']);
  expect(x.resting(BTC)).toHaveLength(1);
  stop();
});
