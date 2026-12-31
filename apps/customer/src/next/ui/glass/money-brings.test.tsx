// @vitest-environment happy-dom
/** Money that is brought over for a payment on the Mac, from the form that lacks it to the same form once it is there. TEST people and TEST figures. */
import { act, useState, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cmp, sub } from '../../base/dec.ts';
import type { Known, Live, Plug, Who } from '../../plug.ts';
import type { Activity, Money, MoneyPreview, MoneyReviewed, Move, Place } from '../../plug/money.ts';
import type { Pay, Payee, PayNow } from '../../plug/pay.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import type { Page } from '../columns/trail.ts';
import { MoneyRoom } from './money.tsx';
import { MoneyIn } from './stage-money.tsx';
import type { RoomProps } from './stage.tsx';

// The lines between the places are laid by their size, and nothing has one here.
vi.mock('./money-routes.tsx', () => ({ Routes: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T,
  live = <T,>(value: T): Live<T> => {
    const now: Known<T> = { is: 'known', value, at: 0 };
    return { read: () => now, watch: () => () => undefined };
  },
  /** One that becomes another. */
  held = <T,>(value: T): Live<T> & { put(next: T): void } => {
    const heard = new Set<() => void>();
    let now: Known<T> = { is: 'known', value, at: 0 };
    return {
      read: () => now,
      watch: (tell) => (heard.add(tell), () => void heard.delete(tell)),
      put(next) {
        now = { is: 'known', value: next, at: 0 };
        for (const tell of heard) tell();
      },
    };
  },
  ana: Payee = { handle: 'test_ana', was: null, lastPaid: 1 },
  move = (id: string, state: Move['state']): Move =>
    partial<Move>({
      id,
      kind: 'withdraw',
      asset: 'USDC',
      words: 'TEST',
      amount: '31',
      fee: '1',
      arrives: '30',
      from: { where: 'trading' },
      to: { where: 'wallet' },
      startedAt: 0,
      endedAt: state === 'arrived' ? 1 : null,
      state,
      late: false,
      now: { where: state === 'arrived' ? 'wallet' : 'on its way', words: 'TEST' },
      steps: [],
      expected: null,
      needs: null,
      problem: null,
      canStop: false,
    });

let box: HTMLElement, root: Root, trail: readonly Page[];
beforeEach(() => {
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});

/** A wallet with $10, and more in trading. `arrive` is the moment in which the $30 are there. */
async function begin(where: 'room' | 'sheet', first: readonly Page[]): Promise<{ arrive(): Promise<void> }> {
  const now = held<PayNow>(partial<PayNow>({ most: '10', off: null, links: true })),
    m1 = held(move('m1', 'moving')),
    none = Object.assign(
      live(partial<Activity>({ lines: [], sums: partial<Activity['sums']>({ in: '0', out: '0', fees: '0', lines: 0 }) })),
      { older: async () => false },
    ),
    preview = (d: Parameters<Money['preview']>[0]): MoneyPreview =>
      partial<MoneyPreview>({
        way: null,
        amount: d.amount as string,
        fee: '1',
        arrives: sub(d.amount as string, '1'),
        takes: null,
        from: null,
        to: null,
        risk: null,
        // Nothing lies in Spending.
        problems: d.from === 'trading' ? [] : [{ field: 'amount', words: 'TEST too little', weight: 'stops' }],
      }),
    money = partial<Money>({
      ways: live([]),
      moves: live([]),
      people: live([]),
      statements: live([]),
      years: live([]),
      gaps: live([]),
      activity: () => none,
      places: live([partial<Place>({ where: 'wallet', read: 'known', value: '10', mayLeave: '10', stuck: [], at: 0 })]),
      preview,
      review: async (d) =>
        partial<MoneyReviewed>({
          id: 'r1',
          draft: d,
          preview: preview(d),
          words: 'TEST words',
          steps: [],
          must: [],
          until: Date.now() + 60_000,
        }),
      send: async () => ({ result: 'accepted', move: 'm1' }),
      move: (id) => (id === 'm1' ? m1 : live(move(id, 'arrived'))),
    }),
    pay = partial<Pay>({
      here: live(true),
      now,
      people: live([ana]),
      items: live([]),
      elsewhere: live([]),
      came: live(null),
      look: (d) => {
        const at = now.read(),
          most = 'value' in at ? at.value.most : null;
        return 'amount' in d && most !== null && cmp(d.amount, most) > 0
          ? [{ field: 'amount', words: 'TEST more than there is', weight: 'stops' }]
          : [];
      },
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
    });
  /** As the frame of the Mac opens a page, see `open` in index.tsx. */
  function Frame(): JSX.Element {
    const [t, set] = useState(first),
      [house] = useState(() =>
        partial<House>({
          plug,
          open: (lane, at, _id, page) =>
            set((o) => (lane === 'stage' ? [...o.slice(0, at + 1), ...(page ? [page] : [])] : page ? [page] : [])),
        }),
      );
    trail = t;
    const props = partial<RoomProps>({ trail: t, back: (keep) => set((o) => o.slice(0, keep)), shut: () => set([]) });
    return <HouseIs.Provider value={house}>{where === 'room' ? <MoneyRoom {...props} /> : <MoneyIn trail={t} />}</HouseIs.Provider>;
  }
  await act(async () => root.render(<Frame />));
  return {
    arrive: () =>
      act(async () => {
        now.put(partial<PayNow>({ most: '40', off: null, links: true }));
        m1.put(move('m1', 'arrived'));
      }),
  };
}
/** What a person sees: a form that waits under its review isn't seen. */
const seen = <T extends HTMLElement>(what: string): T[] => [...box.querySelectorAll<T>(what)].filter((e) => !e.closest('[hidden]'));
const button = (words: string): HTMLButtonElement => {
  const all = seen<HTMLButtonElement>('button'),
    one = all.find((b) => b.textContent!.startsWith(words) && b.getAttribute('aria-disabled') !== 'true');
  if (!one) throw new Error(`no button ${words} among ${all.map((b) => b.textContent).join(' | ')}`);
  return one;
};
/** New words on a button are seen before a press on them counts. */
const press = async (words: string): Promise<void> => {
  const one = await vi.waitFor(() => button(words), 3000);
  await act(async () => one.click());
};
const type = (field: HTMLInputElement, text: string): Promise<void> =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
const amount = (): HTMLInputElement => seen<HTMLInputElement>('.pay-mac .m-amount input')[0]!,
  note = (): HTMLInputElement => seen<HTMLInputElement>('.pay-mac input').find((i) => i.placeholder === 'Say what it is for')!;
/** From the form of the move to the page of the one that was sent. */
async function brings(): Promise<void> {
  await press('Review');
  expect(trail.at(-1)?.k).toBe('suremoney');
  const on = await vi.waitFor(() => button('Hold to withdraw'), 3000);
  on.setPointerCapture = () => undefined;
  await act(async () => void on.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, isPrimary: true, pointerId: 1 })));
  await vi.waitFor(() => expect(trail.at(-1)).toMatchObject({ k: 'move', id: 'm1' }), 4000);
}

// Catches: "Arrived in your wallet" and nothing else, with the payment gone that the money was brought over for (#21516); and a payment that is
// another one after the way back, so that one without an answer could go out a second time.
test.each([
  ['the Money room, by link', 'room', 'link'],
  ['the Money room, to a person', 'room', 'person'],
  ['the sheet, by link', 'sheet', 'link'],
  ['the sheet, to a person', 'sheet', 'person'],
] as const)('once the money is there the payment stands there again as it was, in %s', async (_what, where, to) => {
  const { arrive } = await begin(where, [{ k: 'pay' }]);
  await type(amount(), '40');
  await press(to === 'link' ? 'By link' : 'test_ana');
  await type(note(), 'TEST dinner');
  await press('Bring $31 from trading first');
  const asked = trail.at(-1);
  expect(asked).toMatchObject({ k: 'shift', from: 'trading', to: 'wallet', amount: '31' });
  await brings();
  // As long as it is on its way, nothing goes by itself, and the way back stands there.
  if (where === 'room') expect(button('Back to the payment')).toBeTruthy();

  await arrive();
  await vi.waitFor(() => expect(trail.at(-1)?.k).toBe('pay'));
  expect(amount().value).toBe('40');
  expect(note().value).toBe('TEST dinner');
  expect(seen('.pay-mac')[0]!.textContent).toContain(to === 'link' ? 'Whoever has the link' : '@test_ana');

  await press('Review');
  const review = trail.at(-1),
    opened = asked?.k === 'shift' && asked.pays?.k === 'pay' ? asked.pays.opened : undefined;
  expect(opened).toEqual(expect.any(Number));
  expect(review).toMatchObject({ k: 'surepay', draft: { do: to === 'link' ? 'link' : 'pay', amount: '40', note: 'TEST dinner', opened } });
});

test('whoever changes their mind goes back to the payment before anything is moved', async () => {
  await begin('room', [{ k: 'pay' }]);
  await type(amount(), '40');
  await press('By link');
  await press('Bring $31 from trading first');
  await press('Back to the payment');
  expect(amount().value).toBe('40');
  await press('Bring $31 from trading first');
  await press('Review');
  await press('Back to the payment');
  expect(amount().value).toBe('40');
  expect(seen('.pay-mac')[0]!.textContent).toContain('Whoever has the link');
});

// Catches: the review that lacked the money gone after it, or a form without what was typed under it.
test('a review that lacked the money stands there again, and its form under it', async () => {
  const draft = { do: 'pay', to: ana, amount: '40', note: 'TEST dinner', opened: 7 } as const,
    { arrive } = await begin('room', [{ k: 'surepay', draft }]);
  await press('Bring $31 from trading first');
  await brings();
  await arrive();
  await vi.waitFor(() => expect(trail).toEqual([{ k: 'surepay', draft }]));
  await press('Back');
  expect(amount().value).toBe('40');
  await press('Review');
  expect(trail).toEqual([{ k: 'surepay', draft }]);
});

// Catches: somebody who only looks at a move that arrived, and is led away from it.
test.each(['room', 'sheet'] as const)('a move that was for no payment stays where it is, in the %s', async (where) => {
  await begin(where, [{ k: 'move', id: 'other' }]);
  expect(trail).toEqual([{ k: 'move', id: 'other' }]);
  expect(box.textContent).not.toContain('Back to the payment');
});
