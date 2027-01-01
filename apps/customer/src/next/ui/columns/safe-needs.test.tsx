// @vitest-environment happy-dom
/** "What needs me?" and the receipt give no all-clear while safe money is short or nobody can say (#19790). TEST figures. */
import '../desk/no-owner-stacks.testkit.ts';
import { act, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { Command } from '../../base/command/command.ts';
import { still } from '../../base/still.ts';
import { openVeil } from '../../base/veil.ts';
import { cell } from '../../live/cell.ts';
import type { Account, Danger, Draft, Exit, Hold, Known, Live, Market, Plug, Position } from '../../plug.ts';
import type { Move } from '../../plug/money.ts';
import type { SafeMoneyStatus } from '../../plug/safe-money.ts';
import type { Leaving, Wait } from '../../plug/waits.ts';
import { asked, footOf, leadsTo, titleOf, ToldSum, useAskedTime } from '../glass/asked.tsx';
import { HouseIs, type House } from './kit.tsx';
import { Done } from './sure.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T,
  is = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 2_000 }),
  live = <T,>(value: T): Live<T> => still(is(value));
type Safe = Known<SafeMoneyStatus>;
const safe = (some: Partial<SafeMoneyStatus>): Safe =>
  is(
    partial<SafeMoneyStatus>({
      target: '8000.5',
      outsideSafe: '0',
      inTransitToSafe: '0',
      shortfall: null,
      covered: false,
      moveOffer: null,
      ...some,
    }),
  );
const SHORT = safe({ shortfall: '8000.5' }),
  SAID = 'Your safe money is $8,000.50 short.',
  CLEAR: readonly (Safe | null)[] = [safe({ outsideSafe: '8000.5', shortfall: '0', covered: true }), safe({ target: null }), null],
  READING: readonly Safe[] = [{ is: 'loading' }, safe({ outsideSafe: null, coming: true }), safe({ shortfall: '8000.5', coming: true })],
  UNREAD: readonly Safe[] = [{ is: 'unknown', why: 'TEST' }, safe({ outsideSafe: null })];

const trade = (stop: string | null): Position =>
    partial<Position>({
      market: 'ETH-PERP',
      side: 'long',
      size: '1',
      mark: '2000',
      entry: '2000',
      value: '2000',
      profit: '0',
      stop: stop ? partial<Exit>({ orderId: 's', trigger: stop, result: null, open: null }) : null,
      target: null,
      guardsRead: 'known',
    }),
  STOPS = partial<Danger>({ kind: 'stop', market: 'ETH-PERP', words: 'ETH 6% lower costs $40.', cost: '40', fix: null }),
  bare = (base: string): Danger =>
    partial<Danger>({
      kind: 'no stop',
      market: `${base}-PERP`,
      words: `${base} has no stop.`,
      title: `${base} has no stop`,
      cost: '900',
      when: 'if it falls 50%',
      fix: { do: 'protect', market: `${base}-PERP`, stop: '1900', target: 'keep' } as Draft,
    }),
  SHUT = partial<Danger>({ kind: 'closed market', market: 'ETH-PERP', words: 'ETH takes no orders now.', cost: null, fix: null });

/** `status` null: an app without safe money at all. */
function plugOf(status: Safe | Live<SafeMoneyStatus> | null, more: Partial<Plug> = {}): Plug {
  const none = live([] as never);
  return partial<Plug>({
    mode: 'test',
    who: live({ as: 'person', name: null, blocked: null }) as never,
    markets: live([partial<Market>({ id: 'ETH-PERP', base: 'ETH', kind: 'perp', priceStep: () => '0.1' })]),
    positions: none,
    orders: none,
    holdings: none,
    dangers: none,
    holds: none,
    told: none,
    trades: none,
    quotes: live({}),
    past: none,
    watchlist: none as never,
    fills: none,
    leaving: live(partial<Leaving>({ words: 'TEST', bare: [] })),
    say: () => ({ draft: null, parts: [], problems: [], next: [] }),
    account: live(partial<Account>({ equity: '8000' })),
    walkAway: live(partial<Leaving>({ words: 'TEST', bare: [], walk: { is: 'go', words: 'You can go', line: 'TEST', fix: null } })),
    ...(status ? { safeMoney: partial<NonNullable<Plug['safeMoney']>>({ status: 'read' in status ? status : still(status) }) } : {}),
    ...more,
  });
}
const ASK = 'What needs me?';
interface Told {
  readonly title: string;
  readonly words: readonly string[];
  readonly to: string | undefined;
}
function answer(status: Safe | null, more: Partial<Plug> = {}, ask = ASK): Told {
  const x = asked(plugOf(status, more), ask, false)!;
  return { title: x.title, words: x.topic?.text ?? x.lines.map((l) => l.words), to: leadsTo(x)?.[1].k };
}
async function on(plug: Plug, page: JSX.Element, look: (text: () => string) => Promise<void> | void) {
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box);
  try {
    await act(async () => root.render(<HouseIs.Provider value={partial<House>({ plug })}>{page}</HouseIs.Provider>));
    await look(() => box.textContent!);
  } finally {
    await act(async () => root.unmount());
    box.remove();
  }
}
/** The answer as the search on the computer and the phone draws it: again only when what it listens to has changed. */
function Search({ plug }: { plug: Plug }): JSX.Element {
  useAskedTime(plug, ASK);
  const x = asked(plug, ASK, false)!;
  return (
    <section>
      <h2>{titleOf(x)}</h2>
      <ToldSum x={x} />
      <p>{footOf(x)}</p>
    </section>
  );
}

// Catches: "Only what your stop losses would cost" and "Nothing of yours needs you now" beside "No. Your safe money is $8,000.50 short."
it('names the safe money that is short, and leads to Money', () => {
  expect(answer(SHORT)).toEqual({ title: 'One thing needs you', words: [SAID], to: 'money' });
  const guarded = answer(SHORT, { positions: live([trade('1900')]), dangers: live([STOPS]) });
  expect(guarded).toEqual({ title: 'One thing needs you', words: [SAID, 'ETH 6% lower costs $40.'], to: 'money' });
  expect(answer(safe({ shortfall: '8000.5', inTransitToSafe: '2500' })).words).toEqual([
    'Your safe money is $8,000.50 short, with $2,500 already on its way.',
  ]);
});

it('names a trade without a stop, an order without an answer and a waiting transfer before it', () => {
  expect(answer(SHORT, { positions: live([trade(null)]), dangers: live([bare('ETH')]) })).toEqual({
    title: '2 things need you',
    words: ['ETH has no stop: $900.00 if it falls 50%.', SAID],
    to: 'exit',
  });
  const holds = live([partial<Hold>({ market: 'ETH-PERP', since: 0, words: 'TEST' })]),
    move = partial<Move>({ id: 'm', asset: 'USDC', amount: '50', endedAt: null, needs: { what: 'code' } as never }),
    both = answer(SHORT, { holds, money: partial<NonNullable<Plug['money']>>({ moves: live([move]), people: live([]) }) });
  expect(both.title).toBe('3 things need you');
  expect(both.words).toEqual([
    'ETH: no answer yet. We are asking the exchange.',
    expect.stringMatching(/^\$50.* waits for your code\. It stays where it is until then\.$/),
    SAID,
  ]);
  expect(both.to).toBe('lost');
});

const READY = partial<Wait>({
  id: 'w',
  market: 'ETH-PERP',
  draft: partial<Draft>({ do: 'open', market: 'ETH-PERP', side: 'long', wait: 'w' } as Partial<Draft>),
  act: 'long ETH, 500 USDC, stop 3,038',
  state: 'ready',
  why: null,
});
const waitsOf = (now: Live<readonly Wait[]>): Partial<Plug> => ({ waits: partial<NonNullable<Plug['waits']>>(now) });
// Catches: "ETH: your order is ready" with a bare "not known" at its right end (#21472).
it('says what a ready order is, and what isn’t known where a cost isn’t', () => {
  const ready = 'ETH: your order is ready. Long ETH, 500 USDC, stop 3,038.',
    waits = waitsOf(live([READY]));
  expect(answer(null, waits)).toEqual({ title: 'One thing needs you', words: [ready], to: 'sure' });
  expect(answer(SHORT, waits)).toEqual({ title: '2 things need you', words: [ready, SAID], to: 'sure' });
  expect(answer(null, { ...waits, dangers: live([bare('ETH')]) }).words).toEqual([ready, 'ETH has no stop: $900.00 if it falls 50%.']);
  const unpriced = { ...bare('ETH'), cost: null };
  expect(answer(null, { dangers: live([unpriced]) }).words).toEqual(['ETH has no stop. What that can cost isn’t known right now.']);
});
// Catches: "Nothing of yours needs you now" while nobody has read whether an order lies ready.
it('gives no all-clear before the waiting orders were read', () => {
  const title = (now: Known<readonly Wait[]>, more: Partial<Plug> = {}): string => answer(null, { ...waitsOf(still(now)), ...more }).title;
  expect(title({ is: 'loading' })).toBe('Your waiting orders are still being read');
  expect(title({ is: 'unknown', why: 'TEST' }, { dangers: live([STOPS]) })).toBe('Your waiting orders can’t be read right now');
  expect(title(is([]))).toBe('Nothing of yours needs you now');
});
// Catches: an answer that stays open while the order gets ready, or after it was reviewed or let pass.
it('follows an order that gets ready and is dealt with while the answer stands there', async () => {
  const now = cell<readonly Wait[]>({ is: 'loading' }),
    plug = plugOf(null, waitsOf(now));
  await on(plug, <Search plug={plug} />, async (text) => {
    expect(text()).toContain('still being read');
    await act(async () => now.set(is([READY])));
    expect(text()).toContain('ETH: your order is ready. Long ETH');
    await act(async () => now.set(is([])));
    expect(text()).toContain('Nothing of yours needs you now');
  });
});

// Catches: the shortfall being one of those behind "And 3 more."
it('never leaves it out of a long answer', () => {
  const many = ['A', 'B', 'C', 'D', 'E', 'F', 'G'].map(bare),
    all = answer(SHORT, { dangers: live(many) }),
    shut = answer(SHORT, { dangers: live([...many, SHUT]) });
  expect(all.title).toBe('8 things need you');
  expect(all.words.slice(-2)).toEqual([SAID, 'And 3 more.']);
  expect(shut.title).toBe('9 things to know');
  expect(shut.words.slice(-2)).toEqual([SAID, 'And 4 more.']);
  expect(answer(SHORT, { dangers: live([SHUT]) })).toMatchObject({ title: '2 things to know', words: ['ETH takes no orders now.', SAID] });
});

it('gives no all-clear and no amount where nobody can say', () => {
  for (const [states, title] of [
    [READING, 'Your safe money is still being read'],
    [UNREAD, 'Your safe money can’t be read right now'],
  ] as const)
    for (const one of states) {
      expect(answer(one), JSON.stringify(one)).toEqual({ title, words: [], to: 'money' });
      const guarded = answer(one, { positions: live([trade('1900')]), dangers: live([STOPS]) });
      expect(guarded, JSON.stringify(one)).toEqual({ title, words: ['ETH 6% lower costs $40.'], to: 'money' });
    }
});

it('says today’s words where it is covered, was never set, or there is none', () => {
  for (const one of CLEAR) {
    expect(answer(one)).toEqual({ title: 'Nothing of yours needs you now', words: [], to: 'next' });
    expect(answer(one, { dangers: live([STOPS]) }).title).toBe('Only what your stop losses would cost');
    expect(answer(one, { dangers: live([bare('ETH')]) }).title).toBe('One thing needs you');
  }
});

it('writes the amount as "Am I safe?" writes it', () => {
  for (const shortfall of ['8000.5', '1234.561', '8000', '0.1']) {
    const status = safe({ shortfall }),
      lines = partial<NonNullable<Plug['lines']>>({ on: true, now: live(null), soon: live('no'), dismiss: () => undefined }),
      box = new Command(plugOf(status, { positions: live([trade('1900')]), lines }), {
        here: () => 'ETH-PERP',
        open: () => undefined,
        prepareStop: vi.fn(),
      });
    box.open('Am I safe?');
    const said = box.read().rows[0]!.title;
    box.close();
    expect(said).toContain(answer(status).words[0]);
  }
});

it('follows the safe money while the question stands there, and hides its amount with the others', async () => {
  const now = cell<SafeMoneyStatus>({ is: 'loading' }),
    plug = plugOf(now);
  await on(plug, <Search plug={plug} />, async (text) => {
    expect(text()).toContain('Your safe money is still being read');
    await act(async () => now.set(SHORT));
    expect(text()).toContain(SAID);
    const off = openVeil({ read: () => true, watch: () => () => undefined });
    try {
      await act(async () => undefined);
      expect(text()).toContain('Your safe money is $•••• short.');
      expect(text()).not.toMatch(/8,000/);
    } finally {
      off();
    }
    await act(async () => now.set(CLEAR[0]!));
    expect(text()).toContain('Nothing of yours needs you now');
  });
});

// Catches: "Nothing else needs you. You can leave it alone." under a receipt while safe money is short.
it('the receipt promises nothing while safe money is short or unread, and nothing else in it changes', async () => {
  const LAST = 'Nothing else needs you. You can leave it alone.',
    draft = { do: 'protect', market: 'ETH-PERP', stop: '1900', target: 'keep' } as Draft,
    receipt = async (status: Safe | null, more: Partial<Plug> = {}): Promise<string> => {
      let said = '';
      await on(
        plugOf(status, { positions: live([trade('1900')]), ...more }),
        <Done
          draft={draft}
          out={{ result: 'accepted', filled: '0', price: null, orders: ['0x1'], protected: false }}
          words="TEST"
          since={1_000}
        />,
        (text) => void (said = text()),
      );
      return said;
    };
  const today = await receipt(null);
  expect(today).toContain(LAST);
  for (const one of CLEAR) expect(await receipt(one)).toBe(today);
  for (const one of [SHORT, ...READING, ...UNREAD]) expect(await receipt(one), JSON.stringify(one)).toBe(today.replace(LAST, ''));
  expect(await receipt(SHORT, { dangers: live([bare('BTC')]) })).not.toContain(LAST);
});
