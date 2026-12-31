// @vitest-environment happy-dom
/** News of an order whose fate somebody doesn't know, beside Home's one sentence. TEST figures. */
import '../desk/no-owner-stacks.testkit.ts';
import { act, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import type { Hold, Known, Live, Plug, Told } from '../../plug.ts';
import type { Line as Sentence } from '../../plug/lines.ts';
import type { Move } from '../../plug/money.ts';
import { GlassHome } from '../glass/home.tsx';
import { Opens, type Open } from '../phone/opens.ts';
import { PhoneHome } from '../phone/home.tsx';
import { HouseIs, type House } from './kit.tsx';
import { Line } from '../sheet/moment.ts';
import { needs } from './trail.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T): Live<T> => {
  const now: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => now, watch: () => () => undefined };
};
const nothing: Live<never> = { read: () => LOADING, watch: () => () => undefined };
const LOADING = { is: 'loading' } as const;

function reactive<T>(initial: T): Live<T> & { set(next: T): void } {
  let current: Known<T> = { is: 'known', value: initial, at: 0 };
  const listeners = new Set<() => void>();
  return {
    read: () => current,
    watch: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    set(next: T) {
      current = { is: 'known', value: next, at: 1 };
      for (const fn of listeners) fn();
    },
  };
}

// Catches: "ETH: it didn’t go through" standing nowhere on Home until somebody pressed "Later" on a sentence about today's loss (seen on the beta).
test.each<[string, JSX.Element]>([
  ['laptop', <GlassHome under={false} dock={null} />],
  ['phone', <PhoneHome under={false} />],
])('%s: what became of an order stands before the one sentence, and stays there after "Later"', async (_, page) => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  const line = partial<Sentence>({
      id: 'day:loss',
      moment: 'day',
      words: 'You’ve lost $239.21 since 08:00 with no daily limit.',
      button: 'Set $325 limit',
      press: { open: 'day-limit', most: '325' },
      stake: '239.21',
      until: null,
    }),
    hold: Hold = { market: 'ETH-PERP', since: Date.now() - 60_000, words: 'TEST', review: 'one' },
    reply: Told = { market: 'BTC-PERP', at: Date.now() - 30_000, words: 'TEST', review: 'two', reached: false },
    holds = reactive([hold]),
    became = reactive([reply]),
    opened: string[] = [],
    open: Open = (to) => {
      if (to?.k === 'lost') opened.push(to.review ?? 'legacy');
    },
    plug = partial<Plug>({
      mode: 'test',
      who: live({ as: 'person', name: null, blocked: null }) as never,
      account: nothing,
      positions: live([]),
      holdings: live([]),
      orders: live([]),
      trades: live([]) as never,
      fills: live([]),
      past: live([]) as never,
      previewChanges: nothing,
      events: live([]) as never,
      quotes: live({}) as never,
      worth: () => nothing,
      change: () => nothing,
      candles: () => nothing as never,
      daily: partial<NonNullable<Plug['daily']>>({
        todo: live([]) as never,
        asset: () => nothing,
        assets: live([]) as never,
        board: nothing as never,
        alerts: nothing as never,
      }),
      dangers: live([]),
      markets: live([]),
      watchlist: live([]) as never,
      leaving: nothing,
      told: live([]),
      holds,
      became,
      quote: () => nothing,
      lines: partial<NonNullable<Plug['lines']>>({ on: true, now: live(line), ignore: () => undefined, dismiss: () => undefined }),
    }),
    box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    says = () => box.textContent!;
  try {
    await act(async () =>
      root.render(
        <HouseIs.Provider
          value={partial<House>({
            plug,
            open: (_lane, _at, _id, to) => open(to),
            times: partial<NonNullable<House['times']>>({ line: new Line(), word: () => '' }),
          })}
        >
          <Opens.Provider value={open}>{page}</Opens.Provider>
        </HouseIs.Provider>,
      ),
    );
    const lost = ['ETH: no answer yet', 'BTC: it didn’t go through'];
    for (const one of lost) expect(says()).toContain(one);
    expect(says().indexOf(lost[1]!)).toBeLessThan(says().indexOf(line.words));
    await act(async () => [...box.querySelectorAll('button')].find((b) => b.textContent === 'Later')!.click());
    expect(says()).not.toContain(line.words);
    for (const one of lost) expect(says().split(one)).toHaveLength(2);
    // Same text and time, but each button now opens a different order.
    const visit = (label: string) =>
      act(() => [...box.querySelectorAll<HTMLButtonElement>('button.need')].find((b) => b.textContent?.includes(label))!.click());
    act(() => holds.set([{ ...hold, review: 'three' }]));
    visit(lost[0]!);
    act(() => became.set([{ ...reply, review: 'four' }]));
    visit(lost[1]!);
    expect(opened).toEqual(['three', 'four']);
    act(() => became.set([{ ...reply, review: 'four', reached: true }]));
    expect(says()).toContain('BTC: an answer came');
  } finally {
    await act(async () => root.unmount());
    box.remove();
    vi.unstubAllGlobals();
  }
});

test('pending Home presses keep separate row ids without copying the owner or changing a legacy id', () => {
  const first = { market: 'ETH-PERP', since: 1000, words: 'Waiting.' };
  const holds = live([first, { ...first, review: 'convert:owner:first' }, { ...first, review: 'convert:owner:second' }]);
  const rows = needs(partial<Plug>({ holds, markets: live([]), positions: live([]), dangers: live([]) }));
  expect(rows.map((row) => row.id)).toEqual([
    'need:held:ETH-PERP:1000',
    'need:held:ETH-PERP:1000:convert:first',
    'need:held:ETH-PERP:1000:convert:second',
  ]);
});

// Catches: pending money transfer needing a code hidden under Home's one sentence, and "Later" blanking Home instead of showing the next waiting sentence.
test.each<[string, JSX.Element]>([
  ['laptop', <GlassHome under={false} dock={null} />],
  ['phone', <PhoneHome under={false} />],
])(
  '%s: pending transfer needing a code stays visible above the one sentence, and Later reveals the next waiting sentence',
  async (_, page) => {
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
    const safeLine = partial<Sentence>({
        id: 'start:safe-shortfall',
        moment: 'start',
        urgency: 'safe-money',
        words: 'Your $2,000 safe money is still in trading. Move it out?',
        button: 'Move $2,000',
        press: { do: 'move', asset: 'USDC', amount: '2000', from: 'trading', to: 'wallet' },
        stake: '2000',
        until: null,
      }),
      dayOffer = partial<Sentence>({
        id: 'day:offer',
        moment: 'day',
        urgency: 'day-limit',
        words: 'You’ve lost $239.21 since 08:00 with no daily limit.',
        button: 'Set $325 limit',
        press: { open: 'day-limit', most: '325' },
        stake: '239.21',
        until: null,
      }),
      queue = [safeLine, dayOffer],
      current = reactive<Sentence | null>(safeLine),
      pendingMove = partial<Move>({
        id: 'move-code-1',
        asset: 'USDC',
        amount: '500',
        arrives: '500',
        state: 'needs you',
        from: { where: 'wallet' },
        to: { where: 'trading' },
        startedAt: Date.now() - 10_000,
        endedAt: null,
        needs: { what: 'code', words: 'Enter the code from your email.', until: null },
      }),
      plug = partial<Plug>({
        mode: 'test',
        who: live({ as: 'person', name: null, blocked: null }) as never,
        account: nothing,
        positions: live([]),
        holdings: live([]),
        orders: live([]),
        trades: live([]) as never,
        fills: live([]),
        past: live([]) as never,
        previewChanges: nothing,
        events: live([]) as never,
        quotes: live({}) as never,
        worth: () => nothing,
        change: () => nothing,
        candles: () => nothing as never,
        daily: partial<NonNullable<Plug['daily']>>({
          todo: live([]) as never,
          asset: () => nothing,
          assets: live([]) as never,
          board: nothing as never,
          alerts: nothing as never,
        }),
        dangers: live([]),
        markets: live([]),
        watchlist: live([]) as never,
        leaving: nothing,
        told: live([]),
        holds: live([]),
        became: live([]),
        money: partial<NonNullable<Plug['money']>>({
          moves: live([pendingMove]),
          ways: live([]),
          places: live([]),
          gaps: live([]),
          people: live([]),
          mayLeave: nothing,
          statements: live([]),
          trades: live([]) as never,
          activity: () => ({ ...nothing, older: async () => false }) as never,
          days: () => nothing as never,
          results: () => nothing as never,
        }),
        quote: () => nothing,
        lines: partial<NonNullable<Plug['lines']>>({
          on: true,
          now: current,
          ignore: (ignored) => {
            const idx = queue.findIndex((one) => one.id === ignored.id);
            current.set(idx >= 0 ? (queue[idx + 1] ?? null) : null);
          },
          dismiss: () => current.set(null),
        }),
      }),
      box = document.body.appendChild(document.createElement('div')),
      root = createRoot(box),
      says = () => box.textContent ?? '',
      clickLater = () => {
        const btn = [...box.querySelectorAll('button')].find((b) => b.textContent === 'Later');
        expect(btn).toBeTruthy();
        btn?.click();
      };
    try {
      await act(async () =>
        root.render(
          <HouseIs.Provider
            value={partial<House>({
              plug,
              open: () => undefined,
              times: partial<NonNullable<House['times']>>({ line: new Line(), word: () => '' }),
            })}
          >
            {page}
          </HouseIs.Provider>,
        ),
      );
      // Transfer waiting on a code stands above the one sentence, never hidden under it.
      expect(says()).toContain('$500 waits for your code');
      expect(says()).toContain(safeLine.words);
      expect(says().indexOf('$500 waits for your code')).toBeLessThan(says().indexOf(safeLine.words));

      // Clicking Later on safe-money reveals the next waiting sentence immediately (day:offer) instead of going blank.
      await act(async () => clickLater());
      expect(says()).not.toContain(safeLine.words);
      expect(says()).toContain(dayOffer.words);
      expect(says().split('$500 waits for your code')).toHaveLength(2);

      // Clicking Later again clears day:offer cleanly while the pending transfer stays visible once.
      await act(async () => clickLater());
      expect(says()).not.toContain(dayOffer.words);
      expect(says().split('$500 waits for your code')).toHaveLength(2);
    } finally {
      await act(async () => root.unmount());
      box.remove();
      vi.unstubAllGlobals();
    }
  },
);
