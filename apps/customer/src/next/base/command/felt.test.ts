// @vitest-environment happy-dom
/** "Weird: the stop jumped": told to us, never read as an order, and "Sent" only when it has arrived. */
import { afterEach, expect, it, vi } from 'vitest';
import type { Plug } from '../../plug.ts';
import { FELT, type Felt, whereOf } from '../felt.ts';
import { SENT } from '../felt-here.ts';
import { Command } from './command.ts';
import { feltIn, feltRow } from './felt.ts';
import type { Seen } from './rows.ts';

const stub = <T extends object>(one: object): T => one as T;
const live = <T>(value: T) => ({ read: () => ({ is: 'known' as const, value, at: 0 }), watch: () => () => undefined });
const plug = (more: object = {}): Plug =>
  stub<Plug>({
    mode: 'test',
    markets: live([{ id: 'BTC-PERP', base: 'BTC', quote: 'USDC', name: 'Bitcoin', kind: 'perp', group: 'crypto', open: true }]),
    positions: live([]),
    holdings: live([]),
    orders: live([]),
    dangers: live([]),
    account: live({}),
    watchlist: live([]),
    quotes: live({}),
    quote: () => live({}),
    book: () => live({}),
    who: live({ as: 'person', name: 'TEST' }),
    ...more,
  });
const box = (typed: string, more: object = {}, owns = false) => {
  const told = vi.fn();
  const c = new Command(plug(more), { here: () => 'BTC-PERP', open: vi.fn(), told, ...(owns ? { owns: true as const } : {}) });
  c.open(typed);
  return { c, told };
};
const settled = (c: Command) => vi.waitFor(() => expect(c.read().working).toBe(false));
let off = (): void => undefined;
/** The page around the app, which answers or doesn't. */
const page = (arrives: boolean): Felt[] => {
  const got: Felt[] = [],
    hear = (e: Event): void => {
      const { detail } = e as CustomEvent<Felt>;
      got.push(detail);
      detail.answer(arrives);
    };
  document.documentElement.dataset['felt'] = 'seen';
  window.addEventListener(FELT, hear);
  off = () => window.removeEventListener(FELT, hear);
  return got;
};
afterEach(() => {
  off();
  delete document.documentElement.dataset['felt'];
});

it.each([
  ['weird: the stop jumped', 'the stop jumped'],
  ['Weird the stop jumped', 'the stop jumped'],
  ['that was weird just now', ''],
  ['this is wrong, my entry is 100', 'my entry is 100'],
  ['bug: close btc did nothing', 'close btc did nothing'],
  ['bug when I drag the stop', 'when I drag the stop'],
  ['I hate this', 'this'],
  ['i wish I could close all shorts', 'I could close all shorts'],
])('“%s” is told to us', (typed, own) => expect(feltIn(typed)?.own).toBe(own));
it.each([
  'btc',
  'bug',
  'bug price',
  'long bug 50',
  'close btc',
  'wrong',
  'what is wrong with my stop',
  'wishlist',
  'is this wrong',
  'bugatti',
])('“%s” stays a search', (typed) => expect(feltIn(typed)).toBeNull());
// Catches: "this is weird" answered with "long btc", as a trader's first hour met it.
it.each(['weird', 'this is weird', 'This is weird.', 'that’s weird', "that's weird", 'something is wrong', 'this is wrong'])(
  '“%s” can be sent as it stands',
  (typed) => {
    page(true);
    const [row, ...more] = box(typed).c.read().rows;
    expect(row).toMatchObject({ id: 'step:felt', off: null });
    expect(row?.note).toMatch(/or just press Enter/);
    expect(more).toEqual([]);
  },
);
// Catches: "bug: close btc did nothing" and Enter closing the trade.
it.each(['bug: close btc did nothing', 'weird: long btc 500 10x', 'i wish i could sell everything'])(
  'offers nothing but telling us for “%s”',
  (typed) => {
    page(true);
    const { c } = box(typed);
    expect(c.read().rows.map((r) => r.id)).toEqual(['step:felt']);
  },
);
it('sends the sentence with its place, says so, and is gone', async () => {
  const got = page(true),
    { c, told } = box('weird: the stop jumped');
  c.run(c.read().rows[0]);
  await settled(c);
  expect(got).toHaveLength(1);
  expect(got[0]).toMatchObject({ words: 'weird: the stop jumped', market: 'BTC-PERP' });
  expect(told).toHaveBeenCalledExactlyOnceWith(SENT, true);
  expect(c.read().open).toBe(false);
});
it('on the phone the list says it, and no page opens over the trade', async () => {
  page(true);
  const { c, told } = box('weird: the stop jumped', {}, true);
  c.run(c.read().rows[0]);
  await settled(c);
  expect(told).not.toHaveBeenCalled();
  expect(c.read().hint).toBe(SENT);
});
// Catches: "Sent" for a sentence that nobody got, or the words gone with it.
it('keeps the words where it did not arrive', async () => {
  page(false);
  const { c, told } = box('weird: the stop jumped');
  c.run(c.read().rows[0]);
  await settled(c);
  expect(told).not.toHaveBeenCalled();
  expect(c.read()).toMatchObject({ open: true, text: 'weird: the stop jumped' });
  expect(c.read().hint).toMatch(/didn’t reach us/);
});
it('keeps the moment for whoever adds nothing, and asks only for what somebody wishes', () => {
  page(true);
  const said = box('weird: ').c.read().rows[0];
  expect(said).toMatchObject({ id: 'step:felt', off: null });
  expect(said?.note).toMatch(/or just press Enter/);
  const wish = box('I wish').c.read().rows[0];
  expect(wish?.off).toMatch(/Say what you wish for/);
  expect(wish?.note).not.toMatch(/just press Enter/);
});
it('is a letter where no page takes it, and nothing where nobody would get it', async () => {
  const write = vi.fn(async () => ({ result: 'done' as const })),
    { c, told } = box('weird: the stop jumped', {
      person: { letters: { write }, standing: live(null), devices: live(null), security: live(null) },
    });
  c.run(c.read().rows[0]);
  await settled(c);
  expect(write).toHaveBeenCalledExactlyOnceWith('other', 'weird: the stop jumped');
  expect(told).toHaveBeenCalledWith(SENT, true);
  expect(feltRow(stub<Seen>({ plug: plug() }), 'weird: the stop jumped')).toBeNull();
});
// Catches: a payment link, an invitation or a key in the address going along.
it.each([
  ['/trade/futures', '?symbol=BTC-PERP&layout=pro&token=abc', '/trade/futures?symbol=BTC-PERP&layout=pro'],
  ['/pay/k9f2secret', '?a=1', '/pay'],
  ['/join/abc', '', '/'],
  ['/', '', '/'],
])('of %s%s it says %s', (pathname, search, where) => expect(whereOf({ pathname, search })).toBe(where));
