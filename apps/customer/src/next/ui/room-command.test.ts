/** The plainest words of somebody who has never been here, typed into the search of Home and of the phone. */
import { expect, it, vi } from 'vitest';
import { around } from '../base/around.ts';
import { FIRST } from '../base/recorded.ts';
import type { Account, Live, Plug, Position } from '../plug.ts';
import type { CopyNow, CopyPart } from '../plug/copy.ts';
import { createRoomCommand } from './room-command.ts';

const partial = <T>(one: Partial<T>): T => one as T;
const live = <T>(value: T): Live<T> => ({ read: () => ({ is: 'known', value, at: 0 }), watch: () => () => undefined });
const copied = partial<Extract<CopyNow, { at: 'copied' }>>({ at: 'copied', made: { address: `0x${'ab'.repeat(20)}`, copied: 1 } as never });
const boxOf = (as: 'visitor' | 'person', phone: boolean, more: Partial<Plug> = {}) => {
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
      ...(as === 'person' ? { copy: partial<CopyPart>({ now: live<CopyNow>(copied) }) } : {}),
      ...more,
    }),
    { c, lead } = createRoomCommand({ plug, here: () => null, go, visit, onColours: () => undefined, phone });
  c.open();
  return { c, visit, go, lead };
};

// Catches: typing "what needs me" on Home opened the tour when it appeared among the suggestions.
it('only opens the tour when the person chooses it', () => {
  const show = vi.spyOn(around, 'show').mockImplementation(() => undefined);
  around.fits(true);
  try {
    const { c, lead } = boxOf('person', false);
    c.type('wallet');
    expect(lead(c.read().rows[0])).toEqual({ k: 'place', where: 'wallet' });
    c.type('show me around');
    const tour = c.read().rows.find((r) => r.id === 'place:around');
    expect(tour).toBeDefined();
    expect(lead(tour)).toBeNull();
    expect(show).not.toHaveBeenCalled();
    c.run(tour!);
    expect(show).toHaveBeenCalledTimes(1);
  } finally {
    show.mockRestore();
    around.fits(false);
  }
});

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

// Catches: nobody is offered the recorded trade any more (owner, 27 Dec 2026), and then no way led to it at all.
it.each([false, true])('the recorded trade is found by its words (phone: %s)', (phone) => {
  const { c, visit } = boxOf('visitor', phone, { replay: partial<NonNullable<Plug['replay']>>({}) });
  for (const words of ['recorded trade', 'take over', '25 december']) {
    c.open();
    c.type(words);
    const row = c.read().rows.find((one) => one.id === 'place:recorded');
    expect(row?.title, words).toBe('Take over a recorded trade');
    c.run(row!);
    expect(visit.mock.calls.at(-1)?.[0]).toEqual({ room: 'desk', part: FIRST });
  }
});

// Catches: a page in the search that isn't running, a press that opens nothing, and "pay" or "link" that lead to a page beside the app before
// the money of the person or the coin.
it.each([false, true])('opens our pages beside the app while they run, phone: %s', (phone) => {
  const opened = vi.fn();
  vi.stubGlobal('window', { open: opened });
  const all = [{ name: 'record', page: 'https://record.test' }, { name: 'payouts', page: 'https://payouts.test' }, { name: 'lab' }];
  let sure = true;
  const read = () => (sure ? { is: 'known' as const, value: all, at: 0 } : { is: 'old' as const, value: all, at: 0 });
  const { c, lead } = boxOf('person', phone, { nextDoor: { read, watch: () => () => undefined } });
  const first = (words: string) => {
    c.type(words);
    return c.read().rows[0];
  };
  const titles = (words: string) => {
    c.type(words);
    return c.read().rows.map((r) => r.title);
  };
  try {
    for (const words of ['a trader’s record', 'track record', 'trader record'])
      expect(first(words)?.id, words).toBe('place:next-door-record');
    for (const words of ['payouts', 'payout desk', 'payroll']) expect(first(words)?.id, words).toBe('place:next-door-payouts');
    expect(first('payroll')?.note).toBe('A whole list of people, sent at once from your own wallet.');
    expect(first('pay')?.id).toBe('place:people');
    expect(first('desk')?.id).toBe('place:desk');
    expect(first('trade')?.id).toBe('place:desk');
    expect(titles('partner')).not.toContain('Partner desk');
    expect(titles('lab').some((title) => title.includes('lab'))).toBe(false);
    const page = first('payroll');
    expect(lead(page)).toBeNull();
    expect(opened).not.toHaveBeenCalled();
    c.run(page!);
    expect(opened.mock.calls).toEqual([['https://payouts.test', '_blank', 'noopener,noreferrer']]);
    // The front door stopped answering: nobody knows whether it still runs.
    sure = false;
    expect(titles('payroll')).not.toContain('Payout desk');
  } finally {
    vi.unstubAllGlobals();
  }
});
