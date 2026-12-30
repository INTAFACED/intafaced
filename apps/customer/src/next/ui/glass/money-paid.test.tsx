// @vitest-environment happy-dom
/** The tag beside "Your wallet" in the Mac's money room, from the form of a payment to the page that follows it. TEST people and TEST figures. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import type { Known, Live, Plug, Who } from '../../plug.ts';
import type { Activity, Money, Place } from '../../plug/money.ts';
import type { Pay, PayDraft, Payee, PayItem } from '../../plug/pay.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import type { Page } from '../columns/trail.ts';
import { MoneyRoom } from './money.tsx';
import type { RoomProps } from './stage.tsx';

// The lines between the places are laid by their size, and nothing has one here.
vi.mock('./money-routes.tsx', () => ({ Routes: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T,
  live = <T,>(value: T): Live<T> => {
    const now: Known<T> = { is: 'known', value, at: 0 };
    return { read: () => now, watch: () => () => undefined };
  },
  ana: Payee = { handle: 'test_ana', was: null, lastPaid: 1 },
  item = (some: Partial<PayItem>): PayItem => ({
    id: 'p1',
    kind: 'payment',
    way: 'out',
    who: ana,
    amount: '0.07',
    note: null,
    at: 0,
    state: 'arrived',
    final: true,
    waits: null,
    ends: null,
    may: [],
    proof: null,
    ...some,
  }),
  pays: PayDraft = { do: 'pay', to: ana, amount: '0.07', opened: 1 },
  links: PayDraft = { do: 'link', amount: '0.11', days: 14, opened: 1 };

/** The room, walked from page to page. What it gives back is the tag beside the wallet. */
function room(): { at(...trail: Page[]): Promise<string | null>; text(): string; end(): void } {
  const none = Object.assign(
      live(partial<Activity>({ lines: [], sums: partial<Activity['sums']>({ in: '0', out: '0', fees: '0', lines: 0 }) })),
      { older: async () => false },
    ),
    money = partial<Money>({
      ways: live([]),
      moves: live([]),
      people: live([]),
      statements: live([]),
      years: live([]),
      gaps: live([]),
      activity: () => none,
      places: live([partial<Place>({ where: 'wallet', read: 'known', value: '620.40', mayLeave: '620.40', stuck: [], at: 0 })]),
      preview: (d) => partial<ReturnType<Money['preview']>>({ amount: d.amount, arrives: d.amount, problems: [] }),
    }),
    pay = partial<Pay>({
      here: live(true),
      now: live({ most: '620.40', off: null, links: true }),
      people: live([ana]),
      items: live([
        item({}),
        item({ id: 'l1', kind: 'link', who: null, amount: '0.11', state: 'back' }),
        item({ id: 'a1', kind: 'ask', way: 'in', amount: '18.50', state: 'asked', final: false, may: ['yes', 'no'] }),
      ]),
      elsewhere: live([]),
      came: live(null),
      look: () => [],
      find: async () => null,
      review: () => new Promise(() => undefined),
      leave: () => undefined,
    }),
    plug = partial<Plug>({
      money,
      pay,
      who: live(partial<Who>({ as: 'person' })),
      markets: live([]),
      holdings: live([]),
      positions: live([]),
      account: { read: () => ({ is: 'loading' }), watch: () => () => undefined },
      change: () => ({ read: () => ({ is: 'loading' }), watch: () => () => undefined }),
    }),
    box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    house = partial<House>({ plug, open: () => undefined });
  return {
    async at(...trail) {
      await act(async () =>
        root.render(
          <HouseIs.Provider value={house}>
            <MoneyRoom {...partial<RoomProps>({ trail, back: () => undefined, shut: () => undefined })} />
          </HouseIs.Provider>,
        ),
      );
      return box.querySelector('.vessel.wallet .v-tag')?.textContent ?? null;
    },
    text: () => box.textContent!,
    end() {
      act(() => root.unmount());
      box.remove();
    },
  };
}

// Catches: "−$0.07" beside a wallet that stands without it already, on the page of a payment that arrived or a link that came back (#20506).
test.each([
  ['a payment that arrived', { k: 'pay', who: [ana], amount: '0.07' }, pays, 'p1', '−$0.07', 'Arrived'],
  ['a link that came back', { k: 'pay', link: true, amount: '0.11' }, links, 'l1', '−$0.11', 'Back with you'],
] as const)('the tag beside the wallet stands until it is sent, and not beside %s', async (_what, form, draft, id, tag, says) => {
  const r = room(),
    first: Page = { ...form } as Page;
  try {
    expect(await r.at(first)).toBe(tag);
    expect(await r.at(first, { k: 'surepay', draft })).toBe(tag);
    expect(await r.at(first, { k: 'paid', id })).toBeNull();
    expect(r.text()).toContain(says);
  } finally {
    r.end();
  }
});

// Catches: the figure of a form that is gone, beside a page about something else.
test('the tag goes with its form, also to a page that is no payment', async () => {
  const r = room();
  try {
    expect(await r.at({ k: 'pay', who: [ana], amount: '0.07' })).toBe('−$0.07');
    expect(await r.at({ k: 'place', where: 'wallet' })).toBeNull();
  } finally {
    r.end();
  }
});

// Catches: another amount than the one that is reviewed, because a move still stands in the form behind it.
test('beside the review of what somebody asked for stands that amount, and not what was typed before', async () => {
  const r = room(),
    typed: Page = { k: 'shift', from: 'wallet', to: 'trading', amount: '50' };
  try {
    expect(await r.at(typed)).toBe('−$50.00');
    expect(await r.at({ k: 'paid', id: 'a1' })).toBeNull();
    expect(await r.at({ k: 'surepay', draft: { do: 'answer', item: 'a1' } })).toBe('−$18.50');
  } finally {
    r.end();
  }
});
