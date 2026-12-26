/** The plainest words of somebody who has never been here, typed into the search of Home and of the phone. */
import { expect, it, vi } from 'vitest';
import type { Account, Live, Plug, Position } from '../plug.ts';
import type { CopyNow, CopyPart } from '../plug/copy.ts';
import type { ReplayPart } from '../plug/replay.ts';
import { createRoomCommand } from './room-command.ts';

const partial = <T>(one: Partial<T>): T => one as T;
const live = <T>(value: T): Live<T> => ({ read: () => ({ is: 'known', value, at: 0 }), watch: () => () => undefined });
const copied = partial<Extract<CopyNow, { at: 'copied' }>>({ at: 'copied', made: { address: `0x${'ab'.repeat(20)}`, copied: 1 } as never });
const boxOf = (as: 'visitor' | 'person', phone: boolean) => {
  const visit = vi.fn(),
    go = vi.fn(),
    plug = partial<Plug>({
      mode: 'practice',
      markets: live([]),
      positions: live<Position[]>([]),
      holdings: live([]),
      orders: live([]),
      dangers: live([]),
      trades: live([]) as never,
      watchlist: { ...live([]), set: () => undefined },
      quotes: live({}),
      account: live(partial<Account>({})),
      who: live({ as, name: null, blocked: null }) as Plug['who'],
      quote: () => live({}) as never,
      book: () => live({ bids: [], asks: [] }),
      say: () => ({ draft: null, parts: [], problems: [], next: [] }),
      replay: partial<ReplayPart>({}),
      ...(as === 'person' ? { copy: partial<CopyPart>({ now: live<CopyNow>(copied) }) } : {}),
    }),
    { c } = createRoomCommand({ plug, here: () => null, go, visit, onColours: () => undefined, phone });
  c.open();
  return { c, visit, go };
};

// Catches: "desk", "charts" and "home" answered with "I don't understand that yet", and "trade", "account" and "wallet" led somebody with a
// copied account to the row that clears it, right under Enter.
it.each([
  ['person', false],
  ['visitor', false],
  ['person', true],
  ['visitor', true],
] as const)('a plain word opens its room first (%s, phone: %s)', (as, phone) => {
  const { c } = boxOf(as, phone);
  const first = Object.fromEntries(
    'desk trade trading chart charts terminal home portfolio money wallet account settings positions markets prices deposit'
      .split(' ')
      .map((word) => {
        c.type(word);
        return [word, c.read().rows[0]?.id];
      }),
  );
  expect(first).toEqual({
    desk: 'place:desk',
    trade: 'place:desk',
    trading: 'place:desk',
    chart: 'place:desk',
    charts: 'place:desk',
    terminal: 'place:desk',
    home: 'place:home',
    portfolio: 'place:worth',
    money: 'place:money',
    wallet: 'place:wallet',
    account: 'place:account',
    settings: 'place:account',
    positions: phone ? 'place:home' : 'place:desk',
    markets: 'place:markets',
    prices: 'place:markets',
    deposit: 'place:add',
  });
});

it('Enter on "desk" goes there, and somebody signed out reaches Support', () => {
  const { c, visit } = boxOf('visitor', false);
  c.type('desk');
  c.run(c.read().rows[0]!);
  expect(visit.mock.calls.at(-1)?.[0]).toEqual({ room: 'desk' });
  for (const word of ['help', 'support']) {
    c.open();
    c.type(word);
    expect(c.read().rows[0]?.title).toBe('Write to Support');
  }
  c.run(c.read().rows[0]!);
  expect(visit.mock.calls.at(-1)?.[0]).toMatchObject({ room: 'door', part: 'write' });
});

// Catches: somebody who saw the first minute once, or has an account, and never finds it again (nobody found it on the beta, 26 Dec 2026).
it.each([
  ['person', false],
  ['visitor', false],
  ['person', true],
] as const)('the recorded minute is found in the words people have for it (%s, phone: %s)', (as, phone) => {
  const { c, visit } = boxOf(as, phone);
  for (const words of [
    'show me the first minute',
    'first minute',
    'the first minute',
    'onboarding',
    'intro',
    'tutorial',
    'how does this work',
    'show me around',
  ]) {
    c.open();
    c.type(words);
    expect([words, c.read().rows[0]?.id]).toEqual([words, 'place:first-minute']);
  }
  c.run(c.read().rows[0]!);
  expect(visit.mock.calls.at(-1)?.[0]).toEqual({ room: 'desk', part: 'btc-dec24-1815' });
});
