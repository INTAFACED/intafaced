// @vitest-environment happy-dom
/** Following somebody with practice money, on the laptop and on the phone, with real presses: what a yes is about, and what one press does. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EXAMPLES } from '@intafaced/follow-contract/examples';
import { lookOf } from '../../live/follow/shape.ts';
import type { Live, Plug } from '../../plug.ts';
import type { FollowLook, FollowPart, FollowRow } from '../../plug/follow.ts';
import type { FollowCopies, FollowCopy } from '../../plug/follow-copy.ts';
import { FollowPhone } from './phone.tsx';
import { FollowRoom } from './index.tsx';
import { notYet } from './copy-words.ts';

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
  address: WHOM.toUpperCase().replace('0X', '0x'),
  terms: seen('a', 'holder').terms,
  state: 'running',
  closing: false,
  holds: [{ side: 'long', size: '0.5', coin: 'ETH', stop: null }],
  made: { total: '-12.41', worth: '987.59' },
  began: NOW - 3_600_000,
  ended: null,
  why: null,
  asOf: NOW,
};
let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});
function open(phone: boolean, looks: FollowLook[], { all = [] as FollowCopy[], may = true } = {}) {
  const ask = vi.fn<FollowPart['ask']>(async () => ({ ok: true, value: 'new' })),
    start = vi.fn<FollowCopies['start']>(async () => ({ is: 'unanswered', words: 'No answer came.' })),
    stop = vi.fn<FollowCopies['stop']>(async () => ({ ok: true })),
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
      all: live(all),
      beside: () =>
        live({
          is: 'ready',
          from: NOW - 9,
          until: NOW,
          page: '1003.18',
          copy: '987.59',
          reasons: [{ words: 'Other prices', amount: '-15.59' }],
        }),
      begun: () => null,
      start,
      stop,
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
      other = seen('b', 'machine');
    const { press, start, button, row, says } = open(phone, [loss, other]);
    await press('Follow with practice money');
    expect(says()).toContain('You would have lost money: $1,000 would have become $629.74 to $985.94.');
    expect(button('Follow them')!.disabled).toBe(true);
    await press('I know that it lost money');
    await row(1);
    await press('Follow with practice money');
    expect(button('Follow them')!.disabled).toBe(true);
    await row(0);
    await press('Follow with practice money');
    await press('Follow them');
    expect(start).toHaveBeenCalledTimes(1);
    expect(start.mock.calls[0]![0]).toMatchObject({ look: loss, yes: { verdict: 'less', few: false } });
  });

  // Catches: a second copy, with money of its own, because the answer to the first press got lost.
  it('the same press again goes on with the same one', async () => {
    const { press, start, says } = open(phone, [seen('a', 'holder')]);
    await press('Follow with practice money');
    await press('Follow them');
    expect(says()).toContain('No answer came.');
    start.mockResolvedValueOnce({ is: 'no', words: 'You turned it down.', begun: false });
    await press('Follow them');
    await press('Follow them');
    const [first, second, third] = start.mock.calls.map(([one]) => one.id);
    expect(second).toBe(first);
    // Nothing of that one stood anywhere, so this is a new beginning.
    expect(third).not.toBe(first);
  });

  // Catches: a copy without a stop, or one that begins by terms whose result nobody has shown them.
  it('without a stop it only asks for the answer with one', async () => {
    const look = seen('a', 'holder'),
      { press, ask, start, button } = open(phone, [{ ...look, terms: { ...look.terms, stop: null } }]);
    expect(button('Follow with practice money')).toBeUndefined();
    await act(async () =>
      [...document.querySelectorAll<HTMLElement>('.fo-offer button')].find((b) => b.textContent === 'Stop 10% away')!.click(),
    );
    expect(ask.mock.calls[0]).toEqual([WHOM, expect.objectContaining({ stop: '0.1' }), false]);
    expect(start).not.toHaveBeenCalled();
    await expect(press('Follow them')).rejects.toThrow('no button');
  });

  // Catches: an offer to follow somebody the service refuses anyway.
  it('says in the service’s own words when nobody can follow them', () => {
    const { button, says } = open(phone, [seen('a', 'machine', { never: 'They trade so often that a copy would always come too late.' })]);
    expect(says()).toContain('a copy would always come too late');
    expect(button('Follow with practice money')).toBeUndefined();
  });

  // Catches: a stop by one slip of a finger, a loss in green, or a position without a stop that nobody is told about.
  it('a running copy lies open, and ending it takes two presses', async () => {
    const { at, press, stop, says } = open(phone, [seen('a', 'holder')], { all: [COPY], may: false });
    expect(says()).toContain('So far it lost $12.41 on $1,000.');
    expect(at.querySelector('.fo-copy h2 b')!.className).toBe('n down');
    expect(says()).toContain('no stop stands');
    expect(says()).toContain('Your copy has $15.59 less than the page would have said.');
    await press('Stop following');
    expect(stop).not.toHaveBeenCalled();
    await press('Yes, stop it');
    expect(stop.mock.calls).toEqual([['run']]);
  });

  // Catches: a copy that reads nothing any more and looks as if it followed.
  it('says since when it can’t read them', () => {
    const { says } = open(phone, [seen('a', 'holder')], { all: [{ ...COPY, asOf: NOW - 3_600_000 }] });
    expect(says()).toContain('What they do can’t be read since');
    expect(says()).not.toContain('It follows them');
  });

  it('where nobody can begin one, nothing offers it', () => {
    const { says } = open(phone, [seen('a', 'holder')], { may: false });
    expect(says()).not.toContain('Follow with practice money');
  });
});

// Catches: a yes to an answer about days that are long over.
it('an answer of last week has to be read again first', () => {
  const look = seen('a', 'holder');
  expect(notYet(look, NOW)).toBeNull();
  expect(notYet(look, NOW + 8 * 86_400_000)?.tries).toEqual([{ says: 'Read again', set: 'again' }]);
});
