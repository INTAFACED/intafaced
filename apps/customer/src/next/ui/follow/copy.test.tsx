// @vitest-environment happy-dom
/** Following somebody with practice money, on the laptop and on the phone, with real presses: what a yes is about, and what one press does. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EXAMPLES } from '@intafaced/follow-contract/examples';
import { followLook } from '../../base/follow-of.ts';
import { lookOf } from '../../live/follow/shape.ts';
import type { Live, Plug } from '../../plug.ts';
import type { FollowLook, FollowPart, FollowRow } from '../../plug/follow.ts';
import type { FollowCopies, FollowCopy, TheirTrade } from '../../plug/follow-copy.ts';
import { FollowPhone } from './phone.tsx';
import { FollowRoom } from './index.tsx';
import { copyNow, doesWords, holdsNothing, inCents, notYet, theirRow, upTo } from './copy-words.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const live = <T,>(value: T): Live<T> => {
  const now = { is: 'known', value, at: 0 } as const;
  return { read: () => now, watch: () => () => undefined };
};
const partial = <T,>(some: Partial<T>): T => some as T;
const NOW = Date.now(),
  WHOM = `0x${'ab'.repeat(20)}`;
const seen = (id: string, of: keyof typeof EXAMPLES, more: Partial<FollowLook> = {}): FollowLook => {
  const look = lookOf(EXAMPLES[of]);
  return { ...look, id, address: WHOM, askedAt: NOW, readAt: NOW, terms: { ...look.terms, stop: '0.1' }, ...more };
};
const COPY: FollowCopy = {
  id: 'run',
  look: 'a',
  address: WHOM.toUpperCase().replace('0X', '0x'),
  terms: seen('a', 'holder').terms,
  state: 'running',
  closing: false,
  holds: [{ side: 'long', size: '0.5', coin: 'ETH', stop: null }],
  made: { total: '-12.41' },
  left: '987.59',
  permission: { until: NOW + 80 * 86_400_000, over: false, renews: false },
  needsThem: false,
  began: NOW - 3_600_000,
  ended: null,
  why: null,
  sees: { upTo: NOW, opens: true },
  theirs: [],
};
let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});
function open(phone: boolean, looks: FollowLook[], { all = [] as FollowCopy[] | Live<FollowCopy[]>, may = true } = {}) {
  const ask = vi.fn<FollowPart['ask']>(async () => ({ ok: true, value: 'new' })),
    start = vi.fn<FollowCopies['start']>(async () => ({ is: 'unanswered', words: 'No answer came.' })),
    stop = vi.fn<FollowCopies['stop']>(async () => ({ ok: true })),
    bringBack = vi.fn<FollowCopies['bringBack']>(async () => ({ ok: true, amount: '987.59' })),
    renew = vi.fn<FollowCopies['renew']>(async () => ({ ok: true })),
    fresh = live(seen('new', 'holder')),
    each = new Map(looks.map((one) => [one.id, live(one)])),
    rows = looks.map(({ id, address, terms, askedAt }): FollowRow => ({
      id,
      address,
      terms,
      askedAt,
      state: 'ready',
      percent: 100,
      short: null,
    })),
    copies: FollowCopies = {
      may: live(may),
      all: 'read' in all ? all : live(all),
      beside: () =>
        live({
          is: 'ready',
          from: NOW - 9,
          until: NOW,
          byPage: '1003.18',
          byCopy: '987.59',
          reasons: [{ words: 'Other prices', amount: '-15.59' }],
        }),
      begun: () => null,
      start,
      stop,
      renew,
      bringBack,
    },
    plug = partial<Plug>({
      who: live({ as: 'person', name: null, blocked: null }),
      nextDoor: live([{ name: 'follow' }]) as NonNullable<Plug['nextDoor']>,
      follow: {
        whose: live('anna'),
        looks: live(rows),
        look: (id) => each.get(id) ?? fresh,
        example: () => live(lookOf(EXAMPLES.holder)),
        ask,
        forget: async () => ({ ok: true, value: 1 }),
        copies,
      },
    });
  const at = document.createElement('div');
  document.body.append(at);
  root = createRoot(at);
  act(() =>
    root!.render(
      phone ? <FollowPhone plug={plug} back={() => undefined} door={() => undefined} /> : <FollowRoom plug={plug} door={() => undefined} />,
    ),
  );
  const button = (name: string) => [...at.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim().startsWith(name));
  return {
    at,
    ask,
    start,
    stop,
    renew,
    bringBack,
    button,
    press: (name: string): Promise<void> =>
      act(async () => {
        const one = button(name);
        if (!one) throw new Error(`no button says ${name}`);
        one.click();
      }),
    row: (n: number): Promise<void> => act(async () => at.querySelectorAll<HTMLElement>('.fo-looks button')[n]!.click()),
    says: () => at.textContent ?? '',
  };
}

describe.each([
  ['laptop', false],
  ['phone', true],
] as const)('on the %s', (_, phone) => {
  // Catches: a copy that begins without the person having said yes to the loss, or with a yes they gave to another answer.
  it('a loss needs its own yes, which counts for that one answer', async () => {
    const loss = seen('a', 'scalper'),
      other = seen('b', 'machine', { never: null });
    const { press, start, button, row, says } = open(phone, [loss, other]);
    await press('Copy trader');
    expect(says()).toContain('You would have lost money: $1,000 would have become $629.74 to $985.94.');
    expect(button('Start copying')!.disabled).toBe(true);
    await press('I understand that it lost money');
    await row(1);
    await press('Copy trader');
    expect(button('Start copying')!.disabled).toBe(true);
    await row(0);
    await press('Copy trader');
    await press('Start copying');
    expect(start).toHaveBeenCalledTimes(1);
    expect(start.mock.calls[0]![0]).toMatchObject({ look: loss, yes: { verdict: 'less', few: false } });
  });

  // Catches: a second copy, with money of its own, because the answer to the first press got lost.
  it('the same press again goes on with the same one', async () => {
    const { press, start, says } = open(phone, [seen('a', 'holder')]);
    await press('Copy trader');
    await press('Start copying');
    expect(says()).toContain('No answer came.');
    start.mockResolvedValueOnce({ is: 'no', words: 'You turned it down.', begun: false });
    await press('Start copying');
    await press('Start copying');
    const [first, second, third] = start.mock.calls.map(([one]) => one.id);
    expect(second).toBe(first);
    // Nothing of that one stood anywhere, so this is a new beginning.
    expect(third).not.toBe(first);
  });

  // Catches: a copy without a stop, or one that begins by terms whose result nobody has shown them.
  it('without a stop it only asks for the answer with one', async () => {
    const look = seen('a', 'holder'),
      { ask, start, button } = open(phone, [{ ...look, terms: { ...look.terms, stop: null } }]);
    expect(button('Copy trader')).toBeUndefined();
    await act(async () =>
      [...document.querySelectorAll<HTMLElement>('.fo-offer button')].find((b) => b.textContent === 'Stop loss 10% away')!.click(),
    );
    expect(ask.mock.calls[0]).toEqual([WHOM, expect.objectContaining({ stop: '0.1' }), false]);
    expect(start).not.toHaveBeenCalled();
    expect(button('Start copying')).toBeUndefined();
  });

  // Catches: an offer to follow somebody the service refuses anyway.
  it('says in the service’s own words when nobody can follow them', () => {
    const { button, says } = open(phone, [seen('a', 'machine')]);
    expect(says()).toContain('Your orders would always be late');
    expect(button('Copy trader')).toBeUndefined();
  });

  // Catches: a stop by one slip of a finger, a loss in green, or a position without a stop that nobody is told about.
  it('a running copy lies open, and ending it takes two presses', async () => {
    const { at, press, stop, says } = open(phone, [seen('a', 'holder')], { all: [COPY], may: false });
    expect(says()).toContain('PnL to date −$12.41 on $1,000.');
    expect(at.querySelector('.fo-copy h2 b')!.className).toBe('n down');
    expect(says()).toContain('No stop loss');
    expect(says()).toContain('Your balance is $15.59 below the estimate.');
    await press('Stop copying');
    expect(stop).not.toHaveBeenCalled();
    await press('Close positions and stop');
    expect(stop.mock.calls).toEqual([['run']]);
  });

  // Catches: a message about a copy that opens the newest answer, which is about somebody else.
  it('a message leads to the copy it is about, whoever was looked at last', async () => {
    const other = { ...seen('b', 'scalper'), address: `0x${'cd'.repeat(20)}` };
    const { at, says } = open(phone, [other, seen('a', 'holder')], { all: [COPY] });
    expect(at.querySelector('.fo-copy')).toBeNull();
    await act(async () => followLook.set('copy:run'));
    expect(says()).toContain('PnL to date −$12.41 on $1,000.');
    expect(followLook.read()).toBeNull();
  });
  it('without that answer the trader stands in the field, so that a new one opens the copy', async () => {
    const other = { ...seen('b', 'scalper'), address: `0x${'cd'.repeat(20)}` };
    const { at } = open(phone, [other], { all: [COPY] });
    await act(async () => followLook.set('copy:run'));
    expect([...at.querySelectorAll('input')].map((one) => one.value)).toContain(COPY.address);
  });

  // Catches: a copy that vanishes behind a button the moment it ends, with why it ended and the press for its money.
  it('stays open when it ends before their eyes', async () => {
    let now = COPY;
    const heard = new Set<() => void>(),
      seenAs = new Map<FollowCopy, ReturnType<Live<FollowCopy[]>['read']>>(),
      all: Live<FollowCopy[]> = {
        read: () => seenAs.get(now) ?? (seenAs.set(now, { is: 'known', value: [now], at: 0 }), seenAs.get(now)!),
        watch: (tell) => (heard.add(tell), () => void heard.delete(tell)),
      };
    const { says } = open(phone, [seen('a', 'holder')], { all });
    expect(says()).toContain('PnL to date −$12.41');
    now = { ...COPY, state: 'over', holds: [], ended: NOW, why: 'You reached your own limit for the day, so all your strategies stopped.' };
    act(() => heard.forEach((tell) => tell()));
    expect(says()).toContain('You reached your own limit for the day');
    expect(says()).toContain('Withdraw $987.59');
    expect(says()).toContain('Your last copy, $987.59 left in it');
  });

  // Catches: a sum called final that changes a second later, because a freeze ended the copy and left its trade open.
  it('calls what it made final only once nothing of it is open', async () => {
    for (const [holds, says] of [
      [[], 'Final PnL −$12.41'],
      [COPY.holds, 'PnL to date −$12.41'],
      [null, 'PnL to date −$12.41'],
    ] as const) {
      const now = open(phone, [seen('a', 'holder')], {
        all: [{ ...COPY, state: 'over', ended: NOW, why: 'You froze your account.', holds }],
      });
      await now.press('Your last copy');
      expect(now.says()).toContain(says);
      act(() => root?.unmount());
    }
  });

  // Catches: money that stays on the account of a copy that is over, with nothing here that brings it home, or a press for it while something is open.
  it('brings the money of one that is over home, once nothing is open', async () => {
    const over: FollowCopy = { ...COPY, state: 'over', holds: [], ended: NOW - 60_000, why: 'You stopped it.' },
      { press, bringBack } = open(phone, [seen('a', 'holder')], { all: [over] });
    await press('Your last copy');
    await press('Withdraw $987.59');
    expect(bringBack.mock.calls).toEqual([['run', false]]);
    act(() => root?.unmount());
    for (const [more, says] of [
      [{ holds: COPY.holds }, ['Close positions']],
      [{ holds: null, made: null, left: 'unread' }, ['Close any open positions', 'Withdraw balance']],
      [{ holds: COPY.holds, closing: true }, []],
      [{ left: null }, []],
      // Catches: a button that names a cent less than comes back (#23604).
      [{ holds: [], left: '999.908' }, ['Withdraw $999.91']],
      // Nobody can say what it holds, so that can still change.
      [{ holds: null, left: '999.908' }, ['Close any open positions', 'Withdraw $999.90']],
    ] as const) {
      const now = open(phone, [seen('a', 'holder')], { all: [{ ...over, ...more }] });
      if (!('closing' in more)) await now.press('Your last copy');
      expect([...now.at.querySelectorAll('.fo-copy footer button')].map((b) => b.textContent)).toEqual(says);
      act(() => root?.unmount());
    }
  });

  // Catches: a copy whose permission has ended and that still says it follows them, or one that nobody can let go on or close.
  it('says when its permission ends, and one press lets it go on', async () => {
    const until = NOW + 5 * 86_400_000,
      soon = open(phone, [seen('a', 'holder')], { all: [{ ...COPY, permission: { until, over: false, renews: true } }] });
    expect(soon.says()).toContain('Trading permission ends');
    await soon.press('Renew permission');
    expect(soon.renew.mock.calls).toEqual([['run']]);
    act(() => root?.unmount());
    const ended = open(phone, [seen('a', 'holder')], { all: [{ ...COPY, permission: { until: NOW - 9, over: true, renews: true } }] });
    expect(ended.says()).toContain('Nothing opens or closes until you renew it, even if the trader exits.');
    expect(ended.says()).not.toContain('Copying active');
    act(() => root?.unmount());
    const over = open(phone, [seen('a', 'holder')], { all: [{ ...COPY, state: 'over', permission: null, needsThem: true }] });
    await over.press('Your last copy');
    expect(over.says()).toContain('Close them from your wallet.');
    await over.press('Close positions and withdraw');
    expect(over.bringBack.mock.calls).toEqual([['run', true]]);
  });

  // Catches: a copy that reads nothing any more and looks as if it followed.
  it('says since when it can’t read them', () => {
    const { says } = open(phone, [seen('a', 'holder')], { all: [{ ...COPY, sees: { upTo: NOW - 3_600_000, opens: false } }] });
    expect(says()).toContain('Trader activity can’t be read since');
    expect(says()).not.toContain('Copying active');
  });

  // Catches: "every trade it holds has its stop" right above "no stop stands".
  it('promises no stop that isn’t there', () => {
    const { says } = open(phone, [seen('a', 'holder')], { all: [{ ...COPY, sees: { upTo: NOW - 3_600_000, opens: false } }] });
    expect(says()).toContain('No stop loss on ETH right now.');
    expect(says()).toContain('No stop loss');
    expect(says()).not.toContain('has its stop loss at');
  });

  it('where nobody can begin one, nothing offers it', () => {
    const { says } = open(phone, [seen('a', 'holder')], { may: false });
    expect(says()).not.toContain('Copy trader');
  });
});

// Catches: "$999.76 beside $999.47 is $0.28 more", and reasons that add up to $0.26.
it('page, copy and reasons add up as they stand there', () => {
  const b = inCents({
    byPage: '999.478325921107417411',
    byCopy: '999.761135999999999999',
    reasons: [
      { words: 'prices', amount: '0.285408497897054912' },
      { words: 'fees', amount: '-0.00184' },
      { words: 'parts', amount: '-0.000758419004472324' },
    ],
  });
  expect(b).toEqual({ byPage: '999.47', byCopy: '999.76', reasons: [{ words: 'prices', amount: '0.29' }] });
  const down = inCents({
    byPage: '10.009',
    byCopy: '9',
    reasons: [
      { words: 'a', amount: '-0.5045' },
      { words: 'b', amount: '-0.5045' },
    ],
  });
  expect(down.reasons.map(({ amount }) => amount)).toEqual(['-0.5', '-0.5']);
});

// Catches: "Your copy $999.81" beside "It lost $219.86", and nobody says that the comparison ends an hour earlier.
// Catches: a stop that reads as a promise, and somebody who learns only from their loss how far a price can jump past it.
it('says before the yes that a jump goes past the stop, and how far one went', () => {
  const { terms } = seen('a', 'holder'),
    says = (sharpest: Parameters<typeof doesWords>[1]['sharpest']) => doesWords(terms, { mostLoss: '0.5', sharpest }).join(' ');
  expect(says({ coin: 'HYPE', at: Date.UTC(2026, 11, 3, 14), part: '0.1312' })).toContain(
    'A gap past a stop loss can increase losses up to the full *$1,000* allocation. While they traded, a price in their markets moved by up to *13.2% in one hour* (HYPE, 3 Dec 2026). The next jump can be larger.',
  );
  expect(says(null)).toContain('is unknown');
});

it('says when the comparison lacks how the copy ended', () => {
  expect(upTo({ from: NOW - 7_200_000, until: NOW }, null)).not.toContain('including the close');
  expect(upTo({ from: NOW - 7_200_000, until: NOW }, NOW + 60_000)).toContain('including the close, are added after the next full hour');
  expect(upTo({ from: NOW - 7_200_000, until: NOW }, NOW - 60_000)).not.toContain('including the close');
});

// Catches: "can't be read right now" the moment somebody has begun, before anybody asked for them.
it('one that was just begun says that it begins', () => {
  expect(copyNow({ ...COPY, began: NOW, sees: null }, NOW + 5_000)).toContain('Copying is starting.');
  expect(copyNow({ ...COPY, began: NOW, sees: null }, NOW + 60_000)).toContain('can’t be read right now');
});

// Catches: "it opens nothing" while it still does, and "every trade it holds has its stop" where one has none or nobody can read them.
it('says that it opens nothing only when it opens nothing, and of stops only what stands', () => {
  const stopped = { side: 'long', size: '0.5', coin: 'ETH', stop: { at: '3000', loss: '20' } } as const,
    bare = { side: 'long', size: '1', coin: 'BTC', stop: null } as const,
    says = (holds: FollowCopy['holds'], opens: boolean) => copyNow({ ...COPY, holds, sees: { upTo: NOW - 50_000, opens } }, NOW);
  // Fifty seconds old and it would still open: it follows.
  expect(says([stopped], true)).toMatch(/^Copying active/);
  expect(says([stopped], true)).not.toContain('paused');
  expect(says([stopped], false)).toContain('New positions are paused. Every open position has its stop loss at the exchange.');
  expect(says([stopped, bare], false)).toContain('No stop loss on BTC right now.');
  expect(says([], false)).toContain('No open positions.');
  expect(says(null, false)).toContain('Open positions can’t be read right now either.');
  for (const holds of [[stopped!, bare!], [], null]) expect(says(holds, false)).not.toContain('has its stop loss at');
});

// Catches: a trade of theirs that the copy rightly left alone, and a person who sees nothing happen and takes it for broken.
it('says what became of each of their last trades, also of one it left alone', () => {
  const one = {
    id: 'follow:1',
    coin: 'BTC',
    side: 'buy',
    size: '0.8',
    price: '60000.5',
    at: NOW,
    isPassed: false,
    why: null,
    did: { side: 'buy', size: '0.0077', isOnItsWay: false, words: null },
  } as const;
  const more = (of: Partial<TheirTrade>, now = NOW) => theirRow({ ...one, ...of }, now).more,
    did = (of: Partial<NonNullable<TheirTrade['did']>>) => ({ did: { side: null, size: '0', isOnItsWay: false, words: null, ...of } });
  expect(theirRow(one, NOW)).toEqual({ name: expect.stringMatching(/ bought 0\.8 BTC at 60,000\.5$/), more: 'you bought 0.0077' });
  expect(theirRow({ ...one, side: 'sell', did: { ...one.did, side: 'sell' } }, NOW)).toEqual({
    name: expect.stringMatching(/ sold /),
    more: 'you sold 0.0077',
  });
  expect(more({ did: null, isPassed: true })).toBe('superseded by their next trade');
  expect(more({ did: null, why: 'before_you' })).toBe('not copied: open before you started');
  // Refused: what the copy was meant to hold is a position nobody has.
  expect(more(did({ words: 'too long after their trade' }))).toBe('nothing opened: too long after their trade');
  expect(more(did({ side: 'buy', size: '0.0033', words: 'your limit for one market is reached' }))).toBe(
    'you bought 0.0033, smaller copy: your limit for one market is reached',
  );
  // Nobody has an answer from the exchange, or nobody can read what it did. Then nobody knows either whether something opened.
  for (const [now, says] of [
    [{ size: null }, 'your order can’t be read right now'],
    [{ isOnItsWay: true }, 'your order is on its way'],
  ] as const)
    expect(more(did({ ...now, words: 'your limit for one market is reached' }))).toBe(
      `${says}, held back by your limits: your limit for one market is reached`,
    );
  expect(more(did({ isOnItsWay: true }))).toBe('your order is on its way');
  expect(more(did({ size: null }))).toBe('your order can’t be read right now');
  // Nothing is known to have happened: that is what it says, and no position.
  expect(more({ did: null })).toBe('no order yet');
  expect(more({ did: null }, NOW + 120_000)).toBe('no change to your position');
  // Held back by a limit: "smaller copy" only where something of it did trade.
  expect(more({ why: 'limited' })).toBe('you bought 0.0077, smaller copy: capped by your limits');
  expect(more({ did: null, why: 'limited' }, NOW + 120_000)).toBe('no change to your position, held back by your limits');
  expect(more({ did: null, why: 'limited' })).toBe('no order yet, held back by your limits');
  expect(more({ ...did({ isOnItsWay: true }), why: 'limited' })).toBe('your order is on its way, held back by your limits');
  expect(holdsNothing({ ...COPY, theirs: [] })).toMatch(/Waiting for their next trade/);
  for (const phone of [false, true]) {
    const { says } = open(phone, [seen('a', 'holder')], {
      all: [{ ...COPY, holds: [], theirs: [{ ...one, did: null, why: 'before_you' }] }],
    });
    expect(says()).toContain('not copied: open before you started');
    expect(says()).not.toContain('Waiting for their next trade');
  }
});

// Catches: a yes to an answer about days that are long over.
it('an answer of last week has to be read again first', () => {
  const look = seen('a', 'holder');
  expect(notYet(look, NOW)).toBeNull();
  expect(notYet(look, NOW + 8 * 86_400_000)?.tries).toEqual([{ says: 'Refresh', set: 'again' }]);
});
