// @vitest-environment happy-dom
/**
 * One-click trading on perpetuals: the switch, the ticket's key, and the review that goes by itself. The rules came over from the desk before this one
 * (`before-old-app-2026-12-25`, `one-click.render.test.tsx`). TEST figures.
 */
import './no-owner-stacks.testkit.ts';
import { act, useCallback, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Draft, Known, Live, Market, Outcome, Plug, Position, Preview, Quote, Refused, Reviewed, Setting, Underway } from '../../plug';
import { keeper } from '../../live/kept';
import { DeskEvents, Engine, Shell, type Popup } from './core';
import { TicketLink } from './Link';
import { OneClickAsk, OneClickSwitch, useSending, type StillMeant } from './one-click';
import { Ticket } from './parts/Ticket';
import { Review } from './Review';

vi.mock('./parts/Levels', () => ({ AtLevels: () => null, Profile: () => null }));
vi.mock('./parts/DepthCost', () => ({ DepthCost: () => null }));
vi.mock('./parts/Snapshot', () => ({ LastWeek: () => null, Snapshot: () => null }));
vi.mock('./parts/PriceStudy', () => ({ StopHistory: () => null }));
vi.mock('./parts/Exposure', () => ({ Exposure: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
/** A reading that a test can change, as the page sees it. */
function feed<T>(first: T, is: 'known' | 'old' = 'known') {
  let now = { is, value: first, at: Date.now() } as Known<T>;
  const watchers = new Set<() => void>();
  return {
    read: () => now,
    watch: (run: () => void) => (watchers.add(run), () => void watchers.delete(run)),
    set(value: T, next: 'known' | 'old' = 'known', at = Date.now()) {
      now = { is: next, value, at } as Known<T>;
      for (const run of watchers) run();
    },
  };
}
const market: Market = {
  id: 'X-PERP',
  base: 'X',
  quote: 'USDC',
  name: null,
  kind: 'perp',
  group: 'crypto',
  open: true,
  closed: null,
  maxLeverage: 40,
  sizeStep: '0.01',
  priceStep: () => '0.01',
  minValue: '10',
};
const other: Market = { ...market, id: 'Y-PERP', base: 'Y' };
const free = { equity: '1000', free: '900', marginUsed: '0' };
const position = partial<Position>({
  market: 'X-PERP',
  side: 'long',
  size: '5',
  entry: '100',
  leverage: '1',
  marginMode: 'cross',
  guards: [],
  openedAt: 1,
});

let quotes = feed(partial<Quote>({ mark: '100', last: '100', bid: '99.95', ask: '100.05' }));
let positions = feed<readonly Position[]>([]);
let holds = feed<readonly { market: string; since: number; words: string }[]>([]);
/** The app's own, so that a setting reaches the ticket the way it does there. */
let kept: ReturnType<typeof keeper>;
/** What the engine says of an order: a test's own words on top. */
let says: Partial<Preview> = {};
let reads: (draft: Draft) => Promise<Partial<Reviewed> | Refused> = async () => ({});
let answers: (reviewed: Reviewed, underway?: Underway) => Promise<Outcome>;
const sent: { draft: Draft; size: string | null; atOnce: boolean }[] = [];
const accepted: Outcome = { result: 'accepted', filled: '0', price: null, orders: ['a'], protected: false };
const looked = (draft: Draft): Preview => {
  const size = draft.do === 'open' && draft.size.in === 'base' ? draft.size.amount : draft.do === 'close' ? '5' : '1';
  return {
    problems: [],
    effect: draft.do === 'close' ? 'closes' : 'opens',
    size,
    value: '97',
    margin: '32',
    price: '97',
    slippage: null,
    worst: null,
    fee: '0.01',
    liquidation: { before: null, after: null },
    ifStop: null,
    ifTarget: null,
    before: free,
    after: free,
    ...says,
  } as Preview;
};
const plug = partial<Plug>({
  mode: 'test',
  who: feed({ as: 'person', name: 'TEST', blocked: null }) as never,
  markets: feed([market, other]) as never,
  quote: (id) =>
    (id === market.id
      ? quotes
      : feed(quotes.read().is === 'known' ? (quotes.read() as { value: Quote }).value : partial<Quote>({}))) as Live<Quote>,
  account: feed({ equity: '1000', free: '900', marginUsed: '0' }) as never,
  orders: feed([]) as never,
  fills: feed([]) as never,
  setting: () => feed<Setting>({ leverage: '1', marginMode: 'cross' }),
  kept: (name, first) => kept(name, first),
  preview: looked,
  async review(draft) {
    const said = await reads(draft);
    if ('refused' in said) return said as Refused;
    return { id: 'one', draft, words: 'TEST', until: Date.now() + 30_000, preview: looked(draft), ...said } as Reviewed;
  },
  send(reviewed, underway) {
    sent.push({ draft: reviewed.draft, size: reviewed.preview.size, atOnce: underway?.atOnce === true });
    return answers(reviewed, underway);
  },
});
Object.defineProperties(plug, { positions: { get: () => positions }, holds: { get: () => holds } });

const tell = vi.fn();
let show: (market: Market) => void;
let press: ReturnType<typeof useSending>['begin'];
/** The desk's own shell in small: one window at a time, and beside it the one order that has none. */
function Desk() {
  const [m, to] = useState(market),
    [popped, popup] = useState<Popup | null>(null),
    [asked, ask] = useState<Draft | null>(null),
    [took, take] = useState<{ draft: Draft; atOnce: boolean } | null>(null);
  show = to;
  const { once, begin, loud, end } = useSending();
  press = begin;
  const review = useCallback((draft: Draft, _hold?: unknown, still?: StillMeant) => (still ? begin(draft, still) : ask(draft)), [begin]);
  const sending = once && !once.loud ? once.draft : null;
  const shell = {
    market: m.id,
    review,
    tell,
    popup,
    go: () => {},
    prepare: () => {},
    limit: null,
    instruction: null,
    accepted: took?.draft ?? null,
  };
  return (
    <Engine.Provider value={plug}>
      <Shell.Provider value={shell as never}>
        <DeskEvents.Provider
          value={{
            limit: null,
            instruction: null,
            accepted: took?.draft ?? null,
            acceptedAtOnce: took?.atOnce === true,
            asking: asked,
            sending,
          }}
        >
          <TicketLink>
            <OneClickSwitch />
            <Ticket key={m.id} m={m} />
          </TicketLink>
          {popped === 'oneClick' && <OneClickAsk />}
          {asked && <Review draft={asked} close={() => ask(null)} accepted={(draft) => take({ draft, atOnce: false })} />}
          {once && (
            <Review
              key={once.id}
              draft={once.draft}
              atOnce={once.loud ? undefined : { still: once.still, loud }}
              close={end}
              accepted={(draft) => take({ draft, atOnce: !once.loud })}
            />
          )}
        </DeskEvents.Provider>
      </Shell.Provider>
    </Engine.Provider>
  );
}
let root: Root;
beforeEach(async () => {
  vi.useFakeTimers({
    now: 1_000_000,
    toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame'],
  });
  localStorage.clear();
  quotes = feed(partial<Quote>({ mark: '100', last: '100', bid: '99.95', ask: '100.05' }));
  positions = feed<readonly Position[]>([]);
  holds = feed<readonly { market: string; since: number; words: string }[]>([]);
  kept = keeper({ read: () => 'TEST', watch: () => () => {} });
  says = {};
  reads = async () => ({});
  answers = async () => accepted;
  sent.length = 0;
  tell.mockClear();
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  await act(async () => root.render(<Desk />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

const button = (words: string, within: ParentNode = document) =>
  [...within.querySelectorAll('button')].find((one) => one.textContent!.trim() === words)!;
const click = (on: HTMLElement) => act(async () => on.click());
const pass = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));
const theSwitch = () => document.querySelector<HTMLInputElement>('input[role=switch]')!;
const theKey = () => document.querySelector<HTMLButtonElement>('.orderAction .cta')!;
const keySays = () => theKey().textContent!.replace(/\s+/g, ' ').trim();
const review = () => document.querySelector<HTMLDialogElement>('dialog.review');
const field = (name: string) => document.querySelector<HTMLInputElement>(`[data-label="${name}"] input`)!;
const type = (name: string, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(name), value);
    field(name).dispatchEvent(new Event('input', { bubbles: true }));
  });
const box = (words: string) =>
  [...document.querySelectorAll<HTMLInputElement>('.ticket input[type=checkbox]')].find((one) =>
    one.closest('label')!.textContent!.includes(words),
  )!;
async function turnOn() {
  await click(theSwitch());
  await click(button('Turn it on'));
}
/** A plain limit order for `size` X at 97, without an exit. */
async function limit(size = '1', price = '97') {
  await click(button('limit'));
  await click(document.querySelector<HTMLElement>('button[aria-label="Size in"]')!);
  const coins = [...document.querySelectorAll<HTMLElement>('[data-unit-menu] [role=option]')].find((one) => one.textContent === 'X');
  if (coins) await click(coins);
  await type('Size', size);
  await type('Limit price', price);
  if (box('Auto-sell')?.checked) await click(box('Auto-sell'));
}

describe('one-click trading on perpetuals', () => {
  // Catches: the switch found on, or switched on without the sentence that says what changes. Until then every order keeps its review.
  it('is off until the person accepts what it says, and once it is off again the review is back', async () => {
    await limit();
    expect(theSwitch().checked).toBe(false);
    expect(keySays()).toContain('Review');
    await click(theSwitch());
    expect(document.querySelector('dialog')!.textContent).toContain(
      'sends your limit order, up to $10,000, straight to the exchange without its review',
    );
    expect(theSwitch().checked).toBe(false);
    await click(button('Keep it off'));
    expect(theSwitch().checked).toBe(false);
    await turnOn();
    expect(theSwitch().checked).toBe(true);
    expect(keySays()).toBe('Buy 1 X now Enter');
    await click(theSwitch());
    expect(theSwitch().checked).toBe(false);
    await click(theKey());
    expect(review()).not.toBeNull();
    expect(sent).toEqual([]);
  });

  // Catches: another price, size or side going out than the key said, or the engine not told that nobody read a review.
  it('sends exactly what the key says, once, without a window, and frees the ticket', async () => {
    await turnOn();
    await limit('2.5', '96.5');
    expect(keySays()).toBe('Buy 2.5 X now Enter');
    await click(theKey());
    expect(review()).toBeNull();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      size: '2.5',
      atOnce: true,
      draft: { do: 'open', side: 'long', kind: 'limit', price: '96.5', stop: 'none', target: 'none' },
    });
    expect(tell).toHaveBeenLastCalledWith('Placed: buy 2.5 X at 96.50', true);
    expect(theKey().disabled).toBe(true);
    await click(theKey());
    expect(sent).toHaveLength(1);
  });

  // Catches: a ticket back at a market order with an exit after each press, so that every order takes three clicks before its one.
  it('stays set for the next one, which needs its size only', async () => {
    await turnOn();
    await limit('2.5', '96.5');
    await click(theKey());
    expect(field('Size').value).toBe('');
    expect(box('Auto-sell').checked).toBe(false);
    await type('Size', '1.5');
    expect(keySays()).toBe('Buy 1.5 X now Enter');
    await click(theKey());
    expect(sent.map((one) => one.size)).toEqual(['2.5', '1.5']);
    expect(review()).toBeNull();
  });

  // Catches: an order that did open its review leaving the next one without an exit.
  it('starts anew after an order that had its review', async () => {
    await limit();
    await click(theKey());
    await pass(500);
    await click([...review()!.querySelectorAll('button')].find((one) => one.textContent!.startsWith('Confirm'))!);
    expect(sent).toHaveLength(1);
    expect(field('Limit price')).toBeNull();
    expect(box('Auto-sell').checked).toBe(true);
  });

  // Catches: a double press, a held Enter or an impatient second press sending the order twice. Each review has a key of its own, so nobody else can tell.
  it('a second press sends nothing while the first is read, on its way, or just answered', async () => {
    let read = () => {},
      answer: (said: Outcome) => void = () => {};
    reads = () => new Promise((go) => (read = () => go({})));
    answers = () => new Promise((go) => (answer = go));
    await turnOn();
    await limit();
    const form = document.querySelector('form')!;
    await act(async () => {
      theKey().click();
      theKey().click();
      form.requestSubmit(theKey());
    });
    await click(theKey());
    expect(keySays()).toContain('Sending');
    await act(async () => read());
    expect(sent).toHaveLength(1);
    await click(theKey());
    await act(async () => form.requestSubmit());
    expect(review()).toBeNull();
    await act(async () => answer(accepted));
    await act(async () => form.requestSubmit(theKey()));
    expect(sent).toHaveLength(1);
  });

  // Catches: the order going out although something that only a review says or asks still stands.
  it.each<[string, () => Promise<void> | void]>([
    ['a market order', async () => click(button('market'))],
    ['an order with a stop', async () => click(box('Auto-sell'))],
    ['more than the largest order', async () => type('Size', '103.1')],
    [
      'a price that is too old',
      async () => act(async () => quotes.set((quotes.read() as { value: Quote }).value, 'known', Date.now() - 15_001)),
    ],
    ['a warning', async () => ((says = { problems: [{ field: 'size', words: 'TEST warns', weight: 'warns' }] }), type('Size', '1.1'))],
    ['an order that turns the trade round', async () => ((says = { effect: 'turns' }), type('Size', '1.1'))],
  ])('opens the review for %s', async (_name, change) => {
    await turnOn();
    await limit();
    expect(keySays()).toContain('now');
    await change();
    expect(keySays()).toContain('Review');
    await click(theKey());
    expect(review()).not.toBeNull();
    expect(sent).toEqual([]);
  });

  // Catches: a press on “Review” that lands on “now”, because a price came in between.
  it('opens the review when the key turned to “now” by itself a moment ago', async () => {
    await turnOn();
    await limit();
    const quote = (quotes.read() as { value: Quote }).value;
    await act(async () => quotes.set(quote, 'known', Date.now() - 15_001));
    expect(keySays()).toContain('Review');
    await act(async () => quotes.set(quote));
    expect(keySays()).toContain('now');
    await pass(300);
    await click(theKey());
    expect(review()).not.toBeNull();
    expect(sent).toEqual([]);
  });
  it('sends once the key has said so for a moment', async () => {
    await turnOn();
    await limit();
    const quote = (quotes.read() as { value: Quote }).value;
    await act(async () => quotes.set(quote, 'known', Date.now() - 15_001));
    await act(async () => quotes.set(quote));
    await pass(400);
    await click(theKey());
    expect(review()).toBeNull();
    expect(sent).toHaveLength(1);
  });

  // Catches: Enter somewhere on the desk sending an order, though nobody stands on the ticket. That Enter asks for the order without a key.
  it('the desk’s own Enter opens the review', async () => {
    await turnOn();
    await limit();
    await act(async () => document.querySelector('form')!.requestSubmit());
    expect(review()).not.toBeNull();
    expect(sent).toEqual([]);
  });

  // Catches: this page still sending after it was switched off in another tab, before the press or while the order is checked.
  it.each(['before the press', 'while the order is checked'])(
    'opens the review once it was switched off in another tab %s',
    async (when) => {
      const off = () =>
        localStorage.setItem(
          Object.keys(localStorage).find((one) => one.includes('one-click'))!,
          'null',
        );
      let read = () => {};
      reads = () => new Promise((go) => (read = () => go({})));
      await turnOn();
      await limit();
      if (when === 'before the press') off();
      await click(theKey());
      off();
      await act(async () => read());
      expect(review()).not.toBeNull();
      expect(sent).toEqual([]);
    },
  );

  // Catches: an order in another market taking the place of the one that is on its way, whose answer then reaches nobody.
  it('takes no other order while one is on its way, in any market', async () => {
    let answer: (said: Outcome) => void = () => {};
    answers = () => new Promise((go) => (answer = go));
    await turnOn();
    await limit();
    await click(theKey());
    expect(sent).toHaveLength(1);
    await act(async () => show(other));
    await limit();
    expect(keySays()).toContain('Sending');
    await click(theKey());
    await act(async () => press({ ...sent[0]!.draft, market: other.id } as Draft, () => null));
    expect(sent).toHaveLength(1);
    await act(async () => answer(accepted));
    expect(tell).toHaveBeenLastCalledWith('Placed: buy 1 X at 97.00', true);
  });

  // Catches: an order leaving that is no longer on the ticket, or not saying that it didn't leave.
  it('sends nothing when the ticket changed or was left while the order was checked, and says so', async () => {
    let read = () => {};
    reads = () => new Promise((go) => (read = () => go({})));
    await turnOn();
    await limit();
    await click(theKey());
    await type('Size', '3');
    await act(async () => read());
    expect(tell).toHaveBeenLastCalledWith(expect.stringMatching(/^Not sent: the ticket changed/));
    expect(keySays()).toBe('Buy 3 X now Enter');
    await click(theKey());
    await act(async () => show(other));
    await act(async () => read());
    expect(tell).toHaveBeenLastCalledWith(expect.stringMatching(/^X-PERP: your order was not sent, because you left/));
    expect(sent).toEqual([]);
  });

  // Catches: the engine finding something that the ticket didn't know, and the order going out all the same.
  it.each<[string, Partial<Reviewed> | Refused]>([
    ['another size', { preview: { ...looked({ do: 'cancel', orders: 'all' }), size: '0.9' } }],
    ['something that changed', { changed: ['TEST changed'] }],
    ['a no', { refused: 'next.test', words: 'TEST says no' }],
  ])('opens the review when it comes back with %s', async (_name, back) => {
    await turnOn();
    await limit();
    reads = async () => back;
    await click(theKey());
    expect(sent).toEqual([]);
    expect(review()).not.toBeNull();
  });

  // Catches: a slow exchange, and an order that goes out by itself long after the press.
  it('shows its window when the check takes long, and then waits for a yes', async () => {
    let read = () => {};
    reads = () => new Promise((go) => (read = () => go({})));
    await turnOn();
    await limit();
    await click(theKey());
    expect(review()).toBeNull();
    await pass(1_600);
    expect(review()).not.toBeNull();
    await act(async () => read());
    expect(sent).toEqual([]);
    await pass(500);
    await click([...review()!.querySelectorAll('button')].find((one) => one.textContent!.startsWith('Confirm'))!);
    expect(sent).toHaveLength(1);
  });

  // Catches: our service asking for the review after all, and the desk showing a dead refusal instead of opening it.
  it('opens the review of the same order when our service won’t take it at one press', async () => {
    answers = async () => ({ result: 'refused', code: 'trade.instant_over_cap', words: 'TEST' });
    await turnOn();
    await limit();
    await click(theKey());
    expect(review()!.textContent).toContain('Nothing was sent. This order needs your look first.');
    answers = async () => accepted;
    await pass(500);
    await click([...review()!.querySelectorAll('button')].find((one) => one.textContent!.startsWith('Confirm'))!);
    expect(sent.map((one) => one.atOnce)).toEqual([true, false]);
  });

  // Catches: a refused order shown as placed, and one that nobody answered for shown as placed or as refused.
  it('says a refusal in its own words, and that an order without an answer isn’t known', async () => {
    answers = async () => ({ result: 'refused', code: 'trade.test', words: 'TEST margin is short.' });
    await turnOn();
    await limit();
    await click(theKey());
    expect(review()!.textContent).toMatch(/Declined.*TEST margin is short\./s);
    await click(button('Go back'));
    expect(field('Size').value).toBe('1');
    answers = async () => {
      throw new Error('TEST broke off');
    };
    await click(theKey());
    expect(sent).toHaveLength(2);
    expect(review()!.textContent).toMatch(/Unconfirmed.*Don’t send it again/s);
    expect(tell).not.toHaveBeenCalledWith(expect.stringMatching(/^(Placed|Bought)/), true);
  });

  // Catches: closing made harder than opening.
  it('sends a limit order that only closes', async () => {
    await act(async () => positions.set([position]));
    await turnOn();
    await limit('1', '104');
    await click(box('Reduce only'));
    await type('Close', '100');
    expect(keySays()).toBe('Close 5 X now Enter');
    await click(theKey());
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ atOnce: true, draft: { do: 'close', share: '1', kind: 'limit', price: '104' } });
    expect(tell).toHaveBeenLastCalledWith('Placed: close 5 X at 104.00', true);
  });
});
