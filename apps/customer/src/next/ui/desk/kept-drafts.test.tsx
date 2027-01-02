// @vitest-environment happy-dom
/** A price of another market asks before it takes the ticket, and each market keeps its one unsent order. TEST figures. */
import './no-owner-stacks.testkit.ts';
import { act, Activity, useLayoutEffect, useSyncExternalStore, type ComponentProps, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ONE_LINE_STORAGE_KEY } from '../../base/one-line.ts';
import { cell } from '../../live/cell.ts';
import type {
  Account,
  Draft,
  Fill,
  Hold,
  Known,
  Market,
  Order,
  Outcome,
  Plug,
  Position,
  Preview,
  Quote,
  Reviewed,
  Who,
} from '../../plug.ts';
import type { RunsNow } from '../../plug/runs.ts';
import type { Unsent } from '../../plug/unsent.ts';
import { useShell } from './core.tsx';
import { makeDrafts, type KeptDraft } from './drafts';
import { useHands } from './parts.ts';
import { useScanWatch } from './parts/scan-watch';
import { useScans } from './parts/scans';

/** Which markets have a ticket of their own beside the one of the desk, and how often the desk was arranged anew. */
const desk = vi.hoisted(() => {
  const watchers = new Set<() => void>();
  let now = { beside: [] as string[], twin: false, arranged: 0, hidden: false, watching: false };
  return {
    read: () => now,
    watch: (f: () => void) => (watchers.add(f), () => void watchers.delete(f)),
    set: (next: Partial<typeof now>) => {
      now = { ...now, ...next };
      for (const f of watchers) f();
    },
  };
});
vi.mock('./parts/Levels', () => ({ AtLevels: () => null }));
vi.mock('./parts/PriceCurve', () => ({ Profile: () => null }));
vi.mock('./parts/DepthCost', () => ({ DepthCost: () => null }));
vi.mock('./parts/Snapshot', () => ({ LastWeek: () => null, Snapshot: () => null }));
vi.mock('./parts/PriceStudy', () => ({ StopHistory: () => null }));
vi.mock('./parts/Exposure', () => ({ Exposure: ({ draft }: { draft: Draft | null }) => (draft ? <i data-exposure /> : null) }));
vi.mock('./boxes/Boxes', async () => {
  const { ticket: Ticket } = await import('./parts/Views');
  const box = { show: () => {}, w: 300, h: 700, chosen: {}, choose: () => {} };
  const store = { read: () => ({ setUp: { id: 'main' }, desk: { boxes: {} } }), watch: desk.watch };
  return {
    useBench: () => ({ store }),
    Bench: ({ children }: { children: ReactNode }) => <>{children}</>,
    Bolder: () => null,
    Desk: () => {
      const shell = useShell(),
        hands = useHands(),
        now = useSyncExternalStore(desk.watch, desk.read);
      useLayoutEffect(
        () => (now.hidden ? shell.drafts?.stands(shell.market, 'ticket', true) : undefined),
        [now.hidden, shell.drafts, shell.market],
      );
      return (
        <div>
          {now.watching && <Watch />}
          <div data-main={shell.market} key={now.arranged}>
            <Activity mode={now.hidden ? 'hidden' : 'visible'}>
              <Ticket id="ticket" market={shell.market} {...box} />
            </Activity>
          </div>
          {now.twin && (
            <div data-twin>
              <Ticket id="ticket2" market={shell.market} {...box} />
            </div>
          )}
          {now.beside.map((id) => (
            <div key={id} data-beside={id}>
              <Ticket id={'t' + id} market={id} {...box} />
            </div>
          ))}
          {['BTC', 'ETH'].map((coin) => (
            <button key={coin} type="button" data-list={coin} onClick={() => shell.go('desk', coin + '-PERP')} />
          ))}
          <button type="button" data-press="ETH" onClick={() => hands.press('ETH-PERP', '3050')} />
          <button type="button" data-press="ETH short" onClick={() => hands.press('ETH-PERP', '3060', 'short')} />
          <button type="button" data-press="BTC" onClick={() => hands.press('BTC-PERP', '59000')} />
          <button
            type="button"
            data-close
            onClick={() => shell.review({ do: 'close', market: shell.market, share: '0.5', kind: 'market' })}
          />
          <button type="button" data-warn onClick={() => shell.tell('TEST order warning')} />
          <button type="button" data-key="focus" onClick={() => shell.prepare({ action: 'Focus size', market: shell.market })} />
          <button type="button" data-key="half" onClick={() => shell.prepare({ action: 'Size 50%', market: shell.market })} />
          <button
            type="button"
            data-key="example"
            onClick={() =>
              shell.prepare({
                action: 'Try trade',
                market: shell.market,
                example: { amount: '131', unit: 'quote', leverage: '2', stop: '63000', side: 'short' },
              })
            }
          />
          <button type="button" data-key="sell ETH" onClick={() => shell.prepare({ action: 'Sell at market', market: 'ETH-PERP' })} />
          <button type="button" data-key="buy ETH" onClick={() => shell.prepare({ action: 'Buy at market', market: 'ETH-PERP' })} />
        </div>
      );
    },
  };
});
/** The desk's own review, or two buttons in its place that answer for the exchange. */
const review = vi.hoisted(() => ({ own: false }));
vi.mock('./Review', async (own) => {
  const { Review: Own } = await own<typeof import('./Review')>();
  return {
    Review: (props: ComponentProps<typeof Own>) =>
      review.own ? (
        <Own {...props} />
      ) : (
        <div data-review={JSON.stringify(props.draft)}>
          <button type="button" data-exchange="yes" onClick={() => (props.accepted(props.draft, PRESS, true), props.close())} />
          <button type="button" data-exchange="no" onClick={() => (props.refused?.(props.draft, PRESS), props.close())} />
        </div>
      ),
  };
});
vi.mock('./boxes/DeskBar', () => ({ DeskBar: () => null }));
vi.mock('./boxes/Rooms', () => ({ Rooms: () => null }));
vi.mock('./Commands', () => ({ Commands: () => null }));
vi.mock('./Workspace', () => ({ KeyGuide: () => null, Keys: () => null, DeskKeys: () => null }));
vi.mock('./after', () => ({ Pulse: () => null, AfterLine: () => null }));
vi.mock('./Moved', () => ({ LeftToday: () => null }));
vi.mock('./parts/ActivityNotice', () => ({ ActivityNotice: () => null }));
vi.mock('../../base/command/use-suggestion.ts', () => ({ useSuggestion: () => null }));

import Desktop from './index.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const known = <T,>(value: T): Known<T> => ({ is: 'known', at: Date.now(), value });
const market = (coin: string): Market =>
  partial<Market>({
    id: `${coin}-PERP`,
    base: coin,
    name: coin,
    kind: 'perp',
    open: true,
    closed: null,
    group: 'crypto',
    quote: 'USDC',
    maxLeverage: 40,
    minValue: '10',
    priceStep: () => '1',
    sizeStep: '0.0001',
  });
const MARK: Record<string, string> = { 'BTC-PERP': '60000', 'ETH-PERP': '3000' };
const answer = partial<Preview>({
  problems: [],
  effect: 'opens',
  size: '1',
  value: '100',
  margin: '10',
  price: '100',
  slippage: null,
  worst: '100',
  fee: '0.1',
  liquidation: { before: null, after: null },
  ifStop: '-1',
  ifTarget: null,
  before: { equity: '10000', free: '9000', marginUsed: '0' },
  after: { equity: '10000', free: '8900', marginUsed: '100' },
});
const sent = vi.fn();
/** The name of the press that `waits` and the two buttons are about. */
const PRESS = 'press 1';
let holds = cell<readonly Hold[]>(known([])),
  positions = cell<readonly Position[]>(known([])),
  runs = cell<RunsNow | null>(),
  who = cell<Who>();
function makePlug(): Plug {
  const quotes = Object.fromEntries(
    Object.entries(MARK).map(([id, mark]) => [
      id,
      cell<Quote>(known(partial<Quote>({ mark, last: mark, bid: String(+mark - 1), ask: String(+mark + 1) }))),
    ]),
  );
  return partial<Plug>({
    mode: 'practice',
    who,
    markets: cell<readonly Market[]>(known([market('BTC'), market('ETH')])),
    quotes: cell<Readonly<Record<string, Quote>>>(known({})),
    account: cell<Account>(known(partial<Account>({ equity: '10000', free: '9000', marginUsed: '0' }))),
    positions,
    orders: cell<readonly Order[]>(known([])),
    holds,
    fills: cell<readonly Fill[]>(known([])),
    holdings: cell(known([])),
    watchlist: { ...cell<readonly string[]>(known([])), set: () => {} },
    quote: (id: string) => quotes[id]!,
    book: () => cell(),
    trades: cell(known([])),
    runs: partial<NonNullable<Plug['runs']>>({ now: runs }),
    preview: (() => answer) as Plug['preview'],
    send: sent,
  });
}
function Watch() {
  const watch = useScanWatch(plug, useShell().tell);
  const { scans } = useScans();
  return <button data-watch onClick={() => watch.toggle(scans[0]!)} />;
}
let root: Root;
const at = (sel: string) => document.querySelector<HTMLElement>(sel);
const main = () => at('[data-main]')!;
const turn = () => act(async () => {});
const click = (el: Element | null | undefined) => act(async () => (el as HTMLElement).click());
const button = (words: string | RegExp, where: ParentNode = document) =>
  [...where.querySelectorAll('button')].find((b) =>
    typeof words === 'string' ? b.textContent === words : words.test(b.textContent ?? ''),
  );
const field = (label: string, where: ParentNode = main()) => where.querySelector<HTMLInputElement>(`[data-label="${label}"] input`);
const type = (label: string, value: string, where: ParentNode = main()) =>
  act(async () => {
    const el = field(label, where)!;
    el.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
const tick = (words: string) => [...main().querySelectorAll('label')].find((l) => l.textContent === words)!.querySelector('input')!;
const list = (coin: string) => click(at(`[data-list="${coin}"]`));
const press = (what: string) => click(at(`[data-press="${what}"]`));
const ask = () => at('dialog[aria-label^="Order is on"]');
/** Long enough to have read the question. */
const read = () => act(async () => void vi.advanceTimersByTime(450));
const side = (where: ParentNode = main()) => where.querySelector('.side [aria-pressed=true]')!.textContent;
let plug: Plug;
const render = (p: Plug) => act(async () => root.render(<Desktop plug={p} version={1} at={{ room: 'desk', market: 'BTC-PERP' }} />));
/** Something went out in BTC, and its answer came. `orderId`: it was an order. */
const waits = async (orderId?: string) => {
  await act(async () =>
    holds.set(known([partial<Hold>({ market: 'BTC-PERP', since: 1, words: 'Waiting', review: PRESS, ...(orderId ? { orderId } : {}) })])),
  );
  await act(async () => holds.set(known([])));
};
/** A half-written BTC order with a price, a size, a stop and Post only. */
async function halfWritten() {
  await click(button('limit', main()));
  await click(button('Sell / Short', main()));
  await type('Limit price', '61000');
  await type('Size', '37');
  await type('Stop loss price', '62500');
  await click(tick('Post only'));
}
function expectHalfWritten() {
  expect(main().dataset.main).toBe('BTC-PERP');
  expect(side()).toBe('Sell / Short');
  expect(field('Limit price')!.value).toBe('61000');
  expect(field('Size')!.value).toBe('37');
  expect(field('Stop loss price')!.value).toBe('62500');
  expect(tick('Post only').checked).toBe(true);
}
/** The open desk has fetched the files of the question and of the review by the time that somebody presses. */
beforeAll(async () => void (await Promise.all([import('./PriceFrom'), import('./Review')])));
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  desk.set({ beside: [], twin: false, hidden: false, watching: false });
  holds = cell<readonly Hold[]>(known([]));
  positions = cell<readonly Position[]>(known([]));
  runs = cell<RunsNow | null>(known(partial<RunsNow>({ now: partial<RunsNow['now']>({ id: 'run 1' }) })));
  who = cell<Who>(known(partial<Who>({ as: 'person', name: 'TEST', blocked: null })));
  sent.mockClear();
  localStorage.clear();
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  plug = makePlug();
  await render(plug);
  await turn();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  expect(sent).not.toHaveBeenCalled();
});

describe('a price of another market', () => {
  // Catches: a price pressed in a research group moving the BTC ticket to that market without a word.
  it('names both markets and the price, and changes nothing until somebody says yes', async () => {
    await halfWritten();
    await press('ETH');
    expectHalfWritten();
    expect(ask()!.getAttribute('aria-label')).toBe('Order is on BTC');
    expect(ask()!.textContent).toContain('You pressed ETH at 3,050');
    expect(ask()!.textContent).toContain('Sell / Short · $37.00 · limit 61,000 · stop 62,500 · post only');
    expect(document.activeElement?.textContent).toMatch(/^Keep BTC/);
  });

  // Catches: Escape that takes the price or loses what was typed.
  it.each(['Escape', 'Keep'])('%s leaves the BTC order exactly as it was', async (way) => {
    await halfWritten();
    await press('ETH');
    if (way === 'Escape') await act(async () => void ask()!.dispatchEvent(new Event('cancel', { cancelable: true })));
    else await click(button(/^Keep BTC/, ask()!));
    expect(ask()).toBeNull();
    expectHalfWritten();
  });

  // Catches: the size, the side, the stop or Post only of the BTC order in the ETH order, or the BTC order gone afterwards.
  it('takes only the price along, and the BTC order is there again afterwards', async () => {
    await halfWritten();
    await press('ETH');
    await read();
    await click(button('Change order to ETH', ask()!));
    expect(ask()).toBeNull();
    expect(main().dataset.main).toBe('ETH-PERP');
    expect(field('Limit price')!.value).toBe('3050');
    expect(side()).toBe('Buy / Long');
    expect(field('Size')!.value).not.toBe('37');
    expect(field('Stop loss price')!.value).not.toBe('62500');
    expect(tick('Post only').checked).toBe(false);
    expect(document.activeElement).toBe(field('Size'));
    await list('BTC');
    expectHalfWritten();
  });

  // Catches: the second press of a double click answering a question that nobody has read.
  it('doesn’t take an answer in the moment it opens', async () => {
    await press('ETH');
    await click(button('Change order to ETH', ask()!));
    expect(main().dataset.main).toBe('BTC-PERP');
    expect(ask()).not.toBeNull();
  });

  it('keeps a book price for the only ticket when they share a tab group', async () => {
    await act(async () => desk.set({ hidden: true }));
    await press('BTC');
    await act(async () => desk.set({ hidden: false }));
    expect(field('Limit price')!.value).toBe('59000');
    await act(async () => desk.set({ hidden: true }));
    await press('ETH short');
    await read();
    await click(button('Change order to ETH', ask()!));
    await act(async () => desk.set({ hidden: false }));
    expect(field('Limit price')!.value).toBe('3060');
    expect(side()).toBe('Sell / Short');
  });

  it('a price of the ticket’s own market is taken at once', async () => {
    await press('BTC');
    expect(ask()).toBeNull();
    expect(field('Limit price')!.value).toBe('59000');
  });

  // Catches: the desk's own ticket leaving its market although that group has a ticket of its own.
  it('goes to that market’s own ticket where the desk has one, and the BTC order stays', async () => {
    await act(async () => desk.set({ beside: ['ETH-PERP'] }));
    await halfWritten();
    await press('ETH');
    expect(ask()).toBeNull();
    expectHalfWritten();
    expect(field('Limit price', at('[data-beside="ETH-PERP"]')!)!.value).toBe('3050');
  });

  it('says which unsent ETH order the price goes into, and changes only its limit', async () => {
    await list('ETH');
    await click(button('limit', main()));
    await type('Limit price', '2900');
    await type('Size', '250');
    await click(tick('Post only'));
    await list('BTC');
    await press('ETH');
    expect(ask()!.textContent).toMatch(/unsent ETH order.*\$250.*post only/i);
    await read();
    await click(button('Change order to ETH', ask()!));
    expect(field('Limit price')!.value).toBe('3050');
    expect(field('Size')!.value).toBe('250');
    expect(tick('Post only').checked).toBe(true);
  });
});

describe('the opening order beside a close', () => {
  const position = (openedAt: number) =>
    partial<Position>({ market: 'BTC-PERP', side: 'long', size: '1', openedAt, guards: [], leverage: '2' });
  const toggle = () => click(tick('Reduce only'));
  const unit = () => main().querySelector('[aria-label="Size in"][role="combobox"]')!;
  beforeEach(async () => {
    await act(async () => positions.set(known([position(1)])));
    await click(button('limit', main()));
    await type('Limit price', '58600');
    await click(unit());
    await click(at('[data-unit="base"]'));
    await type('Size', '0.0123');
    await type('Stop loss price', '56100');
    await click(tick('Post only'));
  });

  // Catches: a close share or a fresh dollar proposal replacing the exact coin amount, even after a panel remount.
  it('keeps the opening terms separate from edits to a close', async () => {
    await toggle();
    // What somebody typed stays, in its unit: nobody closes half of a trade who wrote 0.0123 BTC.
    expect(field('Close')!.value).toBe('0.0123');
    expect(at('[aria-label="Close in"]')!.textContent).toBe('BTC');
    expect(main().querySelector('.orderAction .cta')!.textContent).toContain('close 0.0123 BTC');
    await type('Close', '2');
    expect(main().textContent).toContain('Your position is only 1 BTC');
    await press('ETH');
    expect(ask()!.textContent).toContain('close 2 BTC');
    await read();
    await click(ask()!.querySelector('[data-start]'));
    await click(at('[aria-label="Close in"]'));
    await click(at('[data-unit="quote"]'));
    // Catches: a form that breaks while nothing stands in the field.
    expect(field('Close')!.value).toBe('');
    expect(main().querySelector('.orderAction .cta')!.textContent).toMatch(/close\s*(Enter)?$/);
    await type('Close', '500');
    expect(main().querySelector('.orderAction .cta')!.textContent).toContain('close $500.00');
    await type('Close', '81%');
    expect(field('Close')!.value).toBe('81');
    expect(main().querySelector('.orderAction .cta')!.textContent).toContain('close 81%');
    await press('BTC');
    expect(field('Limit price')!.value).toBe('59000');
    await click(button('market', main()));
    await list('ETH');
    expect(field('Size')!.value).not.toBe('0.0123');
    await list('BTC');
    expect(field('Close')!.value).toBe('81');
    await toggle();
    expect(field('Size')!.value).toBe('0.0123');
    expect(unit().textContent).toBe('BTC');
    expect(field('Limit price')!.value).toBe('58600');
    expect(field('Stop loss price')!.value).toBe('56100');
    expect(tick('Post only').checked).toBe(true);
    expect(at('[data-review]')).toBeNull();
  });

  // Catches: a price click taking four resting orders down to one, or an old click waiting to run after the ladder is removed.
  it('refuses a single price until the ladder is explicitly removed', async () => {
    await click(button('+ Ladder', main()));
    await type('From', '59100');
    await type('To', '58050');
    await click(at('[aria-label="One order more"]'));
    await press('BTC');
    expect(field('From')?.value).toBe('59100');
    expect(at('.notice')?.textContent).toContain('− Ladder');
    await toggle();
    await act(async () => desk.set({ hidden: true }));
    await act(async () => desk.set({ hidden: false }));
    await toggle();
    expect(field('From')?.value).toBe('59100');
    expect(field('To')?.value).toBe('58050');
    expect(main().textContent).toContain('4-step');
    expect(field('Size')!.value).toBe('0.0123');
    expect(tick('Post only').checked).toBe(true);
    expect(at('[data-review]')).toBeNull();
    await click(button('− Ladder', main()));
    expect(field('Limit price')!.value).toBe('58600');
    await press('BTC');
    expect(field('Limit price')!.value).toBe('59000');
    expect(tick('Post only').checked).toBe(true);
  });

  // Catches: opening terms stashed behind a close escaping their position or account after a hidden tab returns.
  it.each([
    ['closed position', () => positions.set(known([]))],
    ['new position', () => positions.set(known([position(2)]))],
    ['new account', () => who.set(known(partial<Who>({ as: 'person', name: 'OTHER TEST', blocked: null })))],
  ] as const)('forgets the pending close and opening size on a %s', async (_, change) => {
    await toggle();
    await type('Close', '79');
    await press('BTC');
    await act(async () => desk.set({ hidden: true }));
    await act(async () => change());
    await act(async () => desk.set({ hidden: false }));
    expect(field('Close')).toBeNull();
    await act(async () => positions.set(known([position(3)])));
    await toggle();
    await toggle();
    expect(field('Size')!.value).not.toBe('0.0123');
    expect(field('Size')!.value).not.toBe('79');
    expect(field('Limit price')?.value).not.toBe('59000');
    expect(field('Stop loss price')?.value).not.toBe('56100');
    expect(at('[data-review]')).toBeNull();
  });
});

describe('one unsent order for each market', () => {
  // Catches: a look at ETH in a list throwing away a half-written BTC order (the map's case 1).
  it('is there again after a look at another market, and says since when', async () => {
    await halfWritten();
    await list('ETH');
    expect(field('Size')!.value).not.toBe('37');
    await list('BTC');
    expectHalfWritten();
    expect(main().querySelector('.keptDraft')!.textContent).toMatch(/^Unsent order from/);
    await click(button('Start again', main()));
    expect(main().querySelector('.keptDraft')).toBeNull();
    expect(side()).toBe('Buy / Long');
    await list('ETH');
    await list('BTC');
    expect(main().querySelector('.keptDraft')).toBeNull();
    expect(field('Size')!.value).not.toBe('37');
  });

  // Catches: the short form of a loss hiding the stop and Post only that came back with it.
  it('shows every part of it, also where the ticket is its short form', async () => {
    // Where the ticket asks how much somebody can lose.
    await act(async () => root.unmount());
    localStorage.setItem(ONE_LINE_STORAGE_KEY, '1');
    root = createRoot(document.getElementById('root')!);
    await render(makePlug());
    await halfWritten();
    await act(async () => void at('[aria-label="Size in"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    await click([...document.querySelectorAll<HTMLElement>('[data-unit-menu] [role=option]')].find((o) => o.textContent === 'Loss'));
    expect(main().querySelector('form')!.dataset.loss).toBe('simple');
    await list('ETH');
    await list('BTC');
    expect(main().querySelector('form')!.dataset.loss).toBe('details');
  });

  it('an order nobody touched isn’t kept, so its proposed prices are never old ones', async () => {
    await list('ETH');
    await list('BTC');
    expect(main().querySelector('.keptDraft')).toBeNull();
  });

  // Catches: another arrangement of the desk losing the order, or an old press on a price or a key done once more over it.
  it('stays through another arrangement of the desk, and an old press isn’t carried out again', async () => {
    await press('BTC');
    await type('Limit price', '58000');
    await type('Size', '37');
    // The same desk with its ticket in another place: a new ticket for the same market, and the press on the price is still the last one.
    await act(async () => desk.set({ arranged: 1 }));
    expect(field('Limit price')!.value).toBe('58000');
    expect(field('Size')!.value).toBe('37');
  });

  it('keeps an order warning when somebody focuses a ticket or presses another panel', async () => {
    await click(at('[data-warn]'));
    await act(async () => field('Size')!.focus());
    await act(async () => void main().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
    expect(at('.notice')?.textContent).toContain('TEST order warning');
  });

  it('a desk shortcut cannot focus or edit two visible drafts for the same market', async () => {
    await list('ETH');
    await act(async () => desk.set({ beside: ['ETH-PERP'] }));
    const other = at('[data-beside="ETH-PERP"]')!;
    main().dataset.box = 'ticket1';
    other.dataset.box = 'ticket2';
    await type('Size', '237');
    await type('Size', '321', other);
    const tickets = [...document.querySelectorAll('.orderForm')];
    expect(tickets).toHaveLength(2);
    let both = true;
    for (const form of tickets) {
      Object.defineProperty(form, 'getClientRects', { value: () => (both || other.contains(form) ? [{}] : []) });
    }
    const key = at('[data-key="focus"]')!;
    key.focus();
    await click(key);
    expect(document.activeElement).toBe(key);
    expect(at('.notice')?.textContent).toContain('Choose the ETH-PERP ticket');
    await act(async () => field('Size', other)!.focus());
    // Tabbing through either ticket must neither choose it nor dismiss the question.
    expect(at('.notice')?.textContent).toContain('Choose the ETH-PERP ticket');
    expect(document.activeElement).toBe(field('Size', other));
    await click(field('Size', other));
    expect(at('.notice')).toBeNull();
    await click(at('[data-key="half"]'));
    expect(at('.notice')?.textContent).toContain('Choose the ETH-PERP ticket');
    await act(async () => void main().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
    expect(at('.notice')).toBeNull();
    expect(field('Size')!.value).toBe('237');
    expect(field('Size', other)!.value).toBe('321');
    both = false;
    await click(key);
    expect(document.activeElement).toBe(field('Size', other));
  });

  // Catches: "Buy at market" for ETH finding an old trigger, stop or share to close in the ETH order.
  it('a key that names a whole new order for another market starts from nothing there', async () => {
    await list('ETH');
    await click(button('limit', main()));
    await click(button('Sell / Short', main()));
    await type('Size', '250');
    await list('BTC');
    await halfWritten();
    await click(at('[data-key="buy ETH"]'));
    expect(side()).toBe('Buy / Long');
    expect(field('Limit price')).toBeNull();
    expect(field('Size')!.value).not.toBe('250');
    await list('BTC');
    expectHalfWritten();
  });

  // Catches: an order that may be on its way standing there again as if it had never been sent.
  it('is gone once an order in that market waits for its answer', async () => {
    await halfWritten();
    await list('ETH');
    await waits('order 1');
    await list('BTC');
    expect(field('Size')!.value).not.toBe('37');
    expect(main().querySelector('.keptDraft')).toBeNull();
  });

  it('an order that waits for its answer is not kept when the desk leaves it', async () => {
    await halfWritten();
    await waits('order 1');
    await list('ETH');
    await list('BTC');
    expect(main().querySelector('.keptDraft')).toBeNull();
  });

  // Catches: an accepted order offered once more after a look at another market, or one the exchange turned down lost by it.
  it('is gone once it was accepted, and still there once the exchange said no', async () => {
    const answer = async (says: 'yes' | 'no') => {
      await act(async () => main().querySelector('form')!.requestSubmit());
      await act(async () => vi.waitFor(() => expect(at('[data-review]')).not.toBeNull()));
      expect(JSON.parse(at('[data-review]')!.dataset.review!)).toMatchObject({ market: 'BTC-PERP', side: 'short', lasts: 'maker only' });
      await waits('order 1');
      await click(at(`[data-exchange="${says}"]`));
      await list('ETH');
      await list('BTC');
    };
    await halfWritten();
    await answer('no');
    expectHalfWritten();
    await answer('yes');
    expect(main().querySelector('.keptDraft')).toBeNull();
    expect(field('Size')!.value).not.toBe('37');
  });

  // Catches: a new leverage or a cancelled order in that market taking the unsent order with it.
  it('stays when something that is no order went out there', async () => {
    await halfWritten();
    await waits();
    await list('ETH');
    await waits();
    await list('BTC');
    expectHalfWritten();
  });

  // Catches: "close 50%" of a trade that has gone meant for the next one.
  it('a share to close is only for the trade it was typed for', async () => {
    const trade = (openedAt: number) =>
      partial<Position>({ market: 'BTC-PERP', side: 'long', size: '1', openedAt, guards: [], leverage: '2' });
    await act(async () => positions.set(known([trade(1)])));
    await click(tick('Reduce only'));
    await type('Close', '80');
    await list('ETH');
    await list('BTC');
    expect(field('Close')!.value).toBe('80');
    await list('ETH');
    await act(async () => positions.set(known([trade(2)])));
    await list('BTC');
    expect(field('Close')).toBeNull();
    expect(tick('Reduce only').checked).toBe(false);
    await list('ETH');
    await list('BTC');
    expect(field('Close')).toBeNull();
    expect(tick('Reduce only').checked).toBe(false);
    // A replacement can also arrive while the same market is still visible.
    await click(tick('Reduce only'));
    await type('Close', '60');
    await act(async () => positions.set(known([trade(3)])));
    expect(field('Close')).toBeNull();
    await list('ETH');
    await list('BTC');
    expect(tick('Reduce only').checked).toBe(false);
  });

  // Catches: what was typed on one account standing in the ticket of another, or of a fresh practice run behind the same wallet.
  it.each([
    ['practice run', () => runs.set(known(partial<RunsNow>({ now: partial<RunsNow['now']>({ id: 'run 2' }) })))],
    ['person', () => who.set(known(partial<Who>({ as: 'person', name: 'OTHER TEST', blocked: null })))],
  ] as const)('another %s finds nothing of it, in the ticket or kept', async (_, change) => {
    await list('ETH');
    await type('Size', '250');
    await list('BTC');
    await halfWritten();
    await act(async () => change());
    await turn();
    expect(field('Size')!.value).not.toBe('37');
    expect(side()).toBe('Buy / Long');
    await list('ETH');
    expect(field('Size')!.value).not.toBe('250');
  });

  it('reaches the browser only through what keeps it for one account, and comes back from there after a reload', async () => {
    await halfWritten();
    await list('ETH');
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toMatch(/61000|62500/);
    // The same with such a part, by another page that starts from nothing.
    let orders: Readonly<Record<string, Unsent>> = {},
      whose = cell<{ of: string; orders: typeof orders } | null>(known({ of: 'TEST', orders }));
    const again = async () => {
      await act(async () => root.unmount());
      whose = cell<{ of: string; orders: typeof orders } | null>();
      root = createRoot(document.getElementById('root')!);
      await render({
        ...makePlug(),
        unsent: {
          all: whose,
          keep: (place, one) =>
            void (orders = Object.fromEntries([
              ...Object.entries(orders).filter(([at]) => at !== place),
              ...(one ? [[place, { ...one, at: 1 }]] : []),
            ])),
        },
      });
      await turn();
    };
    await again();
    await halfWritten();
    await again();
    expect(field('Size')!.value).not.toBe('37');
    await act(async () => whose.set(known({ of: 'TEST', orders })));
    expectHalfWritten();
    expect(main().textContent).toContain('Unsent order from');
    // A share of an open trade means something only beside that trade.
    await click(button('Start again'));
    expect(orders).toEqual({});
  });

  // Catches: a half-written order that stays away although the browser holds it, because it was read in the moment the ticket was drawn (#22030).
  it.each(['with the desk', 'behind another tab'])('comes back after a reload when whose it is was known already: %s', async (way) => {
    let orders: Readonly<Record<string, Unsent>> = {};
    const again = async () => {
      await act(async () => root.unmount());
      root = createRoot(document.getElementById('root')!);
      await render({
        ...makePlug(),
        unsent: {
          all: cell(known({ of: 'TEST', orders })),
          keep: (place, one) =>
            void (orders = Object.fromEntries([
              ...Object.entries(orders).filter(([at]) => at !== place),
              ...(one ? [[place, { ...one, at: 1 }]] : []),
            ])),
        },
      });
      await turn();
    };
    await again();
    await halfWritten();
    if (way !== 'with the desk') await act(async () => desk.set({ hidden: true }));
    await again();
    await act(async () => desk.set({ hidden: false }));
    expectHalfWritten();
  });
});

describe('two tickets that go to another market together', () => {
  const twin = () => at('[data-twin]')!;
  /** Both can be seen: happy-dom lays nothing out, and the desk's keys count only what is on screen. */
  const seen = () => vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue(partial<DOMRectList>({ length: 1 }));
  beforeEach(async () => {
    await act(async () => desk.set({ twin: true }));
    await type('Size', '237');
    await click(button('Sell / Short', twin()));
    await type('Size', '321', twin());
  });
  afterEach(() => void vi.restoreAllMocks());
  const expectOwn = () => {
    expect([side(), field('Size')!.value]).toEqual(['Buy / Long', '237']);
    expect([side(twin()), field('Size', twin())!.value]).toEqual(['Sell / Short', '321']);
  };

  it('asks which ticket instead of editing both limits, and never replays a refused price', async () => {
    await click(button('limit', main()));
    await type('Limit price', '46000');
    await click(button('limit', twin()));
    await type('Limit price', '51500', twin());
    await press('BTC');
    expect([field('Limit price')!.value, field('Limit price', twin())!.value]).toEqual(['46000', '51500']);
    expectOwn();
    expect(at('.notice')?.textContent).toContain('Choose the BTC-PERP ticket');
    await act(async () => desk.set({ hidden: true }));
    expect(field('Limit price', twin())!.value).toBe('51500');
    await press('BTC');
    expect(field('Limit price', twin())!.value).toBe('59000');
    await act(async () => desk.set({ hidden: false }));
    expect(field('Limit price')!.value).toBe('46000');
    expectOwn();
  });

  /** As a mouse does it: the press, the keyboard's place, and then the click. */
  const point = async (el: Element, to = 0) => {
    await act(async () => void el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 0 })));
    if (el instanceof HTMLInputElement) await act(async () => el.focus());
    await act(async () => void el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, clientX: to })));
  };
  const key = async (el: Element, name: string, shiftKey = false) => {
    const event = new KeyboardEvent('keydown', { key: name, shiftKey, bubbles: true, cancelable: true });
    await act(async () => void el.dispatchEvent(event));
    return event;
  };
  const limits = () => [field('Limit price')!.value, field('Limit price', twin())!.value];
  const question = () => at('.notice')?.textContent ?? null;

  // A background scan crossing used to replace the question and discard the waiting price.
  it('still takes the price in the chosen ticket after a new match arrives and is dismissed', async () => {
    vi.useFakeTimers();
    const prices = (change24h: string) => known({ 'ETH-PERP': partial<Quote>({ mark: '3000', volume24h: '1000000', change24h }) });
    const feed = cell(prices('0'));
    Object.assign(plug, { quotes: feed });
    localStorage.setItem(
      'desk:practice:TEST:scans',
      JSON.stringify([{ id: 'one', name: 'Rising', set: { floor: 0, when: [{ of: 'day', way: 'above', than: 2 }] } }]),
    );
    await act(async () => desk.set({ watching: true }));
    await click(at('[data-watch]'));
    await click(button('limit', main()));
    await type('Limit price', '46000');
    await click(button('limit', twin()));
    await type('Limit price', '51500', twin());
    await press('BTC');
    expect(question()).toContain('Choose the BTC-PERP ticket for 59,000');
    const tick = (change: string) =>
      act(() => {
        feed.set(prices(change));
        vi.advanceTimersByTime(3000);
      });
    tick('0.03');
    expect(at('.notices [role=alert]')?.textContent).toContain('Choose the BTC-PERP ticket for 59,000');
    expect(at('.notices [role=status]')?.textContent).toContain('New matches · Rising · ETH');
    await point(at('[aria-label="Dismiss scan notification"]')!);
    expect(at('.notices [role=status]')).toBeNull();
    expect(limits()).toEqual(['46000', '51500']);
    await point(field('Size', twin())!);
    expect(limits()).toEqual(['46000', '59000']);
    expectOwn();
    expect(question()).toBeNull();
    await click(at('[data-warn]'));
    tick('0');
    tick('0.04');
    expect(at('.notices [role=alert]')?.textContent).toContain('TEST order warning');
    expect(at('.notices [role=status]')?.textContent).toContain('Rising');
    await act(async () => who.set(known(partial<Who>({ as: 'person', name: 'OTHER TEST', blocked: null }))));
    expect(at('.notices [role=status]')).toBeNull();
  });

  describe('and one is chosen for a shortcut', () => {
    beforeEach(() => {
      seen();
    });
    const sell = () => key(document.body, 's');
    const tabPast = async () => {
      await key(document.body, 'Tab');
      await act(async () => field('Size', twin())!.focus());
      expect(question()).toBe('Choose the BTC-PERP ticket for Sell at market: click it, or press Enter in it.');
      expectOwn();
    };

    it('S changes only the chosen ticket, once, without taking the keyboard from Size', async () => {
      await click(button('limit', main()));
      await click(button('limit', twin()));
      await type('Limit price', '51500', twin());
      await click(button('Buy / Long', twin()));
      await sell();
      const words = question();
      await point(field('Size')!);
      expect([side(), field('Size')!.value, field('Limit price')]).toEqual(['Sell / Short', '237', null]);
      expect([side(twin()), field('Size', twin())!.value, field('Limit price', twin())!.value]).toEqual(['Buy / Long', '321', '51500']);
      expect(document.activeElement).toBe(field('Size'));
      expect(words).toContain('Choose the BTC-PERP ticket for Sell at market: click it, or press Enter in it.');
      expect(question()).toBeNull();
      await point(field('Size', twin())!);
      expect(side(twin())).toBe('Buy / Long');
      await click(button('Buy / Long', main()));
      await act(async () => desk.set({ hidden: true }));
      await act(async () => desk.set({ hidden: false }));
      expect(side()).toBe('Buy / Long');
      await act(async () => desk.set({ arranged: desk.read().arranged + 1 }));
      expect(side()).toBe('Buy / Long');
      await list('ETH');
      await list('BTC');
      expect(side()).toBe('Buy / Long');
    });

    it('a size key sizes just that order and leaves the keyboard alone', async () => {
      // Drawn anew, so nobody has touched either yet.
      await act(async () => desk.set({ arranged: desk.read().arranged + 1 }));
      expect(main().querySelector('[data-exposure]')).toBeNull();
      await key(document.body, '5');
      const words = question();
      await point(main().querySelector('form')!);
      expect(main().querySelector('[data-exposure]')).not.toBeNull();
      expect([field('Size')!.value, field('Size', twin())!.value]).toEqual(['4500', '321']);
      expect(document.activeElement).toBe(field('Size', twin()));
      expect(words).toContain('set Size to 50%');
    });

    it('Focus size leaves a pressed field alone, otherwise focuses Size only once', async () => {
      await click(button('limit', main()));
      await key(document.body, 'q', true);
      await point(field('Limit price')!);
      expect(document.activeElement).toBe(field('Limit price'));
      expect(question()).toBeNull();
      await key(document.body, 'q', true);
      const words = question();
      await point(twin().querySelector('form')!);
      expect(document.activeElement).toBe(field('Size', twin()));
      expect(words).toContain('focus Size');
      expectOwn();
      await key(document.body, 'q', true);
      await point(main().querySelector('form')!);
      expect(document.activeElement).toBe(field('Size'));
      await act(async () => field('Size', twin())!.focus());
      await act(async () => desk.set({ arranged: desk.read().arranged + 1 }));
      expect(document.activeElement).toBe(field('Size', twin()));
    });

    it('an example fills only the chosen order', async () => {
      await click(at('[data-key="example"]'));
      const words = question();
      await point(field('Size')!);
      expect([side(), field('Size')!.value, field('Stop loss price')?.value]).toEqual(['Sell / Short', '131', '63000']);
      expect(field('Size', twin())!.value).toBe('321');
      expect(words).toContain('example order');
    });

    it('Shift and Tab pass by, then Enter chooses without opening Review', async () => {
      await key(document.body, 'b', true);
      await key(document.body, 'Shift');
      await key(document.body, 'Tab');
      await act(async () => field('Size')!.focus());
      expectOwn();
      await act(async () => field('Size', twin())!.focus());
      const enter = await key(field('Size', twin())!, 'Enter');
      expect(enter.defaultPrevented).toBe(true);
      expect(side(twin())).toBe('Buy / Long');
      expect(field('Limit price', twin())).not.toBeNull();
      expect(field('Limit price')).toBeNull();
      expect(at('[data-review]')).toBeNull();
      expect((await key(field('Size', twin())!, 'Enter')).defaultPrevented).toBe(false);
    });

    it.each([
      ['Review', { do: 'open', side: 'long', kind: 'market', size: { amount: '237' } }],
      ['Reverse', { do: 'flip', market: 'BTC-PERP' }],
      ['Close half', { do: 'close', market: 'BTC-PERP', share: '0.5' }],
    ] as const)('%s ends the question and reviews what stood', async (which, expected) => {
      if (which !== 'Review')
        await act(async () =>
          positions.set(
            known([
              partial<Position>({
                market: 'BTC-PERP',
                side: 'long',
                size: '1',
                openedAt: 1,
                guards: [],
                leverage: '2',
                room: '0.02',
                liquidation: '59000',
              }),
            ]),
          ),
        );
      await sell();
      await tabPast();
      await point(which === 'Review' ? main().querySelector('.orderAction [type=submit]')! : button(which, main())!);
      await act(async () => vi.waitFor(() => expect(at('[data-review]')).not.toBeNull()));
      expect(JSON.parse(at('[data-review]')!.dataset['review']!)).toMatchObject(expected);
      expect(question()).toBeNull();
      expectOwn();
    });

    it.each(['press', 'letter', 'dismissal', 'drag', 'account', 'practice run'])('forgets the shortcut after another %s', async (way) => {
      await sell();
      await tabPast();
      if (way === 'press') await point(at('[data-warn]')!);
      else if (way === 'letter') await key(field('Size', twin())!, '5');
      else if (way === 'drag') await point(field('Size')!, 40);
      else if (way === 'account') await act(async () => who.set(known(partial<Who>({ as: 'person', name: 'OTHER TEST', blocked: null }))));
      else if (way === 'practice run')
        await act(async () => runs.set(known(partial<RunsNow>({ now: partial<RunsNow['now']>({ id: 'run 2' }) }))));
      else await point(at('.notice button')!);
      expect(question() ?? '').not.toContain('Choose');
      await point(field('Size')!);
      expect(side()).toBe('Buy / Long');
    });

    it('a drag that ends without a click also drops the shortcut', async () => {
      await sell();
      const form = main().querySelector('form')!;
      await act(async () => void form.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
      expect(question()).toContain('Choose the BTC-PERP ticket');
      await act(async () => void form.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, buttons: 1, clientX: 40 })));
      expect(question()).toBeNull();
      await point(field('Size')!);
      expectOwn();
    });

    it('a newer shortcut or price replaces what waited', async () => {
      await sell();
      await key(document.body, 'b', true);
      await point(field('Size', twin())!);
      expect(side(twin())).toBe('Buy / Long');
      expect(field('Limit price', twin())).not.toBeNull();
      await sell();
      await press('BTC');
      await point(field('Size')!);
      expect(side()).toBe('Buy / Long');
      expect(field('Limit price')!.value).toBe('59000');
      await press('BTC');
      await sell();
      await point(field('Size')!);
      expect(side()).toBe('Sell / Short');
      expect(field('Limit price')).toBeNull();
    });

    it('the clicked side, limit tab or size button gets the last word', async () => {
      await click(button('limit', main()));
      await sell();
      await point(button('Buy / Long', main())!);
      expect(side()).toBe('Buy / Long');
      expect(field('Limit price')).toBeNull();
      await sell();
      await point(button('limit', main())!);
      expect(side()).toBe('Sell / Short');
      expect(field('Limit price')).not.toBeNull();
      await key(document.body, '5');
      await point(button('25%', main())!);
      expect(field('Size')!.value).toBe('2250');
      await key(document.body, 'b');
      await point(button('10%', main())!);
      expect(side()).toBe('Buy / Long');
      expect(field('Size')!.value).toBe('900');
      expect(field('Size', twin())!.value).toBe('321');
    });

    // Catches: a ticket that takes what waited and loses the tick, so an order somebody took the stop off still has one.
    it.each(['shortcut', 'price'])('a press on a checkbox gives that ticket the waiting %s and still changes the tick', async (what) => {
      const stop = main().querySelector<HTMLInputElement>('input[type=checkbox]:checked')!;
      if (what === 'price') await click(button('limit', main()));
      await (what === 'price' ? press('BTC') : sell());
      await act(async () => void stop.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
      await click(stop);
      await act(async () => void vi.advanceTimersByTime(1));
      if (what === 'price') expect(field('Limit price')!.value).toBe('59000');
      else expect(side()).toBe('Sell / Short');
      expect(stop.checked).toBe(false);
      expect(field('Size', twin())!.value).toBe('321');
      expect(question()).toBeNull();
    });

    it('keeps both drafts when a follower has no layout yet at the key press', async () => {
      await list('ETH');
      await type('Size', '111');
      await type('Size', '222', twin());
      await list('BTC');
      Object.defineProperty(twin().querySelector('form')!, 'getClientRects', { value: () => [] });
      await click(at('[data-key="sell ETH"]'));
      expect([field('Size')!.value, field('Size', twin())!.value]).toEqual(['111', '222']);
      await point(field('Size', twin())!);
      expect([side(), side(twin())]).toEqual(['Buy / Long', 'Sell / Short']);
    });

    it('keeps an unnamed shortcut when a second ticket appears during the market change', async () => {
      await act(async () => desk.set({ hidden: true }));
      await act(async () => {
        at('[data-key="sell ETH"]')!.click();
        desk.set({ hidden: false });
      });
      expect(main().dataset.main).toBe('ETH-PERP');
      expect([side(), side(twin())]).toEqual(['Buy / Long', 'Buy / Long']);
      await point(field('Size', twin())!);
      expect([side(), side(twin())]).toEqual(['Buy / Long', 'Sell / Short']);
      expect(question()).toBeNull();
      await list('BTC');
      expectOwn();
    });
  });

  describe('and one is chosen for the pressed price', () => {
    beforeEach(async () => {
      await click(button('limit', main()));
      await type('Limit price', '46000');
      await click(button('limit', twin()));
      await type('Limit price', '51500', twin());
      await press('BTC');
      expect(question()).toContain('Choose the BTC-PERP ticket for 59,000');
      expect(limits()).toEqual(['46000', '51500']);
    });

    // Catches: a press into a ticket that only closes the question, so that the price has to be typed by hand (#20698).
    it.each(['Limit price', 'Size'])('a press into its %s takes it, and the other stays as it was', async (label) => {
      const pressed = field(label, twin())!;
      await point(pressed);
      expect(limits()).toEqual(['46000', '59000']);
      expectOwn();
      expect(question()).toBeNull();
      // Whoever goes on typing types where they pressed.
      expect(document.activeElement).toBe(pressed);
      // One answer: a press into the other one afterwards takes nothing.
      await point(field('Limit price')!);
      expect(limits()).toEqual(['46000', '59000']);
    });

    it('a press beside its fields takes it too, and the size has the keyboard', async () => {
      await point(main().querySelector('form')!);
      expect(limits()).toEqual(['59000', '51500']);
      expect(document.activeElement).toBe(field('Size'));
    });

    it('its own buttons still do what they say', async () => {
      await point(button('Sell / Short', main())!);
      expect(limits()).toEqual(['59000', '51500']);
      expect(side()).toBe('Sell / Short');
    });

    // Catches: a review with a price that wasn't in the ticket when its button was pressed.
    it('a press on Review reviews the order as it stood', async () => {
      await point(main().querySelector('.orderAction [type=submit]')!);
      await act(async () => vi.waitFor(() => expect(at('[data-review]')).not.toBeNull()));
      expect(JSON.parse(at('[data-review]')!.dataset['review']!)).toMatchObject({ price: '46000' });
      expect(question()).toBeNull();
    });

    it('from the keyboard, going past a ticket chooses nothing, and Enter chooses without a review', async () => {
      await key(field('Size')!, 'Tab');
      await act(async () => field('Size')!.focus());
      await act(async () => field('Size', twin())!.focus());
      expect(limits()).toEqual(['46000', '51500']);
      expect(question()).toContain('Choose the BTC-PERP ticket');
      const enter = await key(field('Size', twin())!, 'Enter');
      expect(enter.defaultPrevented).toBe(true);
      expect(limits()).toEqual(['46000', '59000']);
      expect(at('[data-review]')).toBeNull();
      expect((await key(field('Size', twin())!, 'Enter')).defaultPrevented).toBe(false);
    });

    it.each(['press', 'letter', 'dismissal', 'drag'])('is forgotten after a %s that chooses none', async (way) => {
      if (way === 'press') await point(at('[data-warn]')!);
      else if (way === 'letter') await key(field('Size')!, '5');
      else if (way === 'drag') await point(field('Limit price')!, 40);
      else await point(at('.notice button')!);
      expect(question() ?? '').not.toContain('Choose');
      await point(field('Limit price')!);
      expect(limits()).toEqual(['46000', '51500']);
    });

    // Catches: two tickets behind tabs, where the press that shows one of them already throws the price away.
    it('waits while somebody opens the tab a ticket is behind', async () => {
      const tab = document.createElement('button');
      tab.dataset.tab = 'ticket2';
      document.querySelector('.workArea')!.append(tab);
      await point(tab);
      expect(question()).toContain('Choose the BTC-PERP ticket for 59,000');
      await point(field('Size', twin())!);
      expect(limits()).toEqual(['46000', '59000']);
    });

    it('a newer price takes its place', async () => {
      await point(at('[data-press="BTC"]')!);
      expect(question()).toContain('Choose the BTC-PERP ticket for 59,000');
      await point(field('Limit price')!);
      expect(limits()).toEqual(['59000', '51500']);
    });

    // Catches: a price that somebody pressed waiting for whoever comes next.
    it('goes with the account it was pressed in', async () => {
      await act(async () => who.set(known(partial<Who>({ as: 'person', name: 'OTHER TEST', blocked: null }))));
      await turn();
      expect(question()).toBeNull();
      await click(button('limit', main()));
      await point(field('Limit price')!);
      expect(field('Limit price')!.value).not.toBe('59000');
    });
  });

  it('a confirmed market change with two followers chooses no order for the price or side', async () => {
    await list('ETH');
    await click(button('limit', main()));
    await type('Limit price', '2900');
    await click(button('limit', twin()));
    await type('Limit price', '3100', twin());
    await list('BTC');
    await press('ETH short');
    expect(ask()!.textContent).toContain('choose one to edit');
    expect(ask()!.textContent).toContain('limit 2,900');
    expect(ask()!.textContent).toContain('limit 3,100');
    await read();
    await click(button('Change order to ETH', ask()!));
    expect(main().dataset.main).toBe('ETH-PERP');
    expect(at('.notice')?.textContent).toContain('Choose the ETH-PERP ticket');
    expect([field('Limit price')!.value, field('Limit price', twin())!.value]).toEqual(['2900', '3100']);
    expect(side()).toBe('Buy / Long');
    // The side that was pressed goes to the same ticket as its price.
    await click(field('Size'));
    expect([field('Limit price')!.value, field('Limit price', twin())!.value]).toEqual(['3060', '3100']);
    expect([side(), side(twin())]).toEqual(['Sell / Short', 'Buy / Long']);
    await list('BTC');
    expectOwn();
  });

  // Catches: the side and the size of one ticket in the other after a look at another market (#20358).
  it('each comes back with its own side and size', async () => {
    await list('ETH');
    expect(field('Size')!.value).not.toBe('237');
    expect(field('Size', twin())!.value).not.toBe('321');
    await type('Size', '55', twin());
    await list('BTC');
    expectOwn();
    await list('ETH');
    expect(field('Size')!.value).not.toBe('55');
    expect(field('Size', twin())!.value).toBe('55');
  });

  // Catches: a ticket that nobody typed in taking over what stands in the other one, or its "Start again" emptying that one.
  it('a ticket started again comes back empty, and the other keeps its order', async () => {
    await list('ETH');
    await list('BTC');
    await click(button('Start again', main()));
    await list('ETH');
    await list('BTC');
    expect(main().querySelector('.keptDraft')).toBeNull();
    expect(field('Size')!.value).not.toBe('321');
    expect([side(twin()), field('Size', twin())!.value]).toEqual(['Sell / Short', '321']);
  });

  it('a price of another market names both orders it leaves, and both are there again afterwards', async () => {
    await press('ETH');
    expect(ask()!.textContent).toContain('Buy / Long · $237.00');
    expect(ask()!.textContent).toContain('Sell / Short · $321.00');
    await read();
    await click(button('Change order to ETH', ask()!));
    await list('BTC');
    expectOwn();
  });

  // Catches: an order that may be on its way offered again by the other ticket, or a refused one coming back in the wrong one.
  it('neither offers an order while one waits, a refusal gives each its own back, and a yes clears both', async () => {
    const answer = async (says: 'yes' | 'no') => {
      await act(async () => main().querySelector('form')!.requestSubmit());
      await act(async () => vi.waitFor(() => expect(at('[data-review]')).not.toBeNull()));
      await waits('order 1');
      await click(at(`[data-exchange="${says}"]`));
      await list('ETH');
      await list('BTC');
    };
    await answer('no');
    expectOwn();
    await answer('yes');
    expect(document.querySelector('.keptDraft')).toBeNull();
    expect(field('Size')!.value).not.toBe('237');
    expect(field('Size', twin())!.value).not.toBe('321');
    await type('Size', '237');
    await type('Size', '321', twin());
    await list('ETH');
    await waits('order 2');
    await list('BTC');
    expect(document.querySelector('.keptDraft')).toBeNull();
  });

  it('another person finds nothing in either', async () => {
    await act(async () => who.set(known(partial<Who>({ as: 'person', name: 'OTHER TEST', blocked: null }))));
    await turn();
    await list('ETH');
    await list('BTC');
    expect(document.querySelector('.keptDraft')).toBeNull();
    expect(field('Size')!.value).not.toBe('237');
    expect(field('Size', twin())!.value).not.toBe('321');
  });

  // Catches: "Buy at market" for ETH throwing both unsent ETH orders away, and then only asking which ticket is meant.
  it('a key for a whole new order elsewhere asks which ticket, and takes nothing away', async () => {
    await list('ETH');
    await type('Size', '250');
    await type('Size', '350', twin());
    await click(button('Sell / Short', twin()));
    await list('BTC');
    seen();
    await click(at('[data-key="buy ETH"]'));
    expect(main().dataset.main).toBe('ETH-PERP');
    expect(at('.notice')?.textContent).toContain('Choose the ETH-PERP ticket');
    expect([field('Size')!.value, field('Size', twin())!.value]).toEqual(['250', '350']);
    expect(side(twin())).toBe('Sell / Short');
    await point(field('Size', twin())!);
    expect(side(twin())).toBe('Buy / Long');
    expect([field('Size')!.value, field('Size', twin())!.value]).toEqual(['250', '350']);
    await list('BTC');
    expectOwn();
  });
});

describe('an order that went out without an answer, and then another one', () => {
  const twin = () => at('[data-twin]')!;
  /** What the exchange says to each order in turn. */
  let says: ('nothing' | 'no' | 'no at once' | 'yes' | 'slow')[] = [];
  let answers: (out: Outcome) => void;
  let reviews = 0;
  /** How many they have sent before: only the first receipt is a window. */
  let byHand = cell(known({ sent: 0 }));
  beforeEach(async () => {
    review.own = true;
    says = [];
    reviews = 0;
    byHand = cell(known({ sent: 0 }));
    const shelves = new Map<string, unknown>();
    await render({
      ...plug,
      kept: ((name: string, first: unknown) => {
        const one = shelves.get(name) ?? cell(known(first));
        shelves.set(name, one);
        return name === 'desk:by-hand' ? { read: byHand.read, watch: byHand.watch, set: () => {} } : one;
      }) as NonNullable<Plug['kept']>,
      review: async (draft) =>
        partial<Reviewed>({ id: `review ${++reviews}`, draft, preview: answer, words: 'TEST', until: Date.now() + 60_000 }),
      // As the engine does it: the hold stands under the name of its review before anything leaves, and ends with a no.
      send: async (reviewed, underway) => {
        const now = says.shift();
        if (!now) throw new Error('TEST: nobody asked for this order');
        if (now === 'no at once') return { result: 'refused', code: 'TEST.no', words: 'TEST no' };
        const { id } = reviewed;
        holds.set(
          known([partial<Hold>({ market: 'BTC-PERP', since: Date.now(), words: 'Waiting', review: id, orderId: `order of ${id}` })]),
        );
        await Promise.resolve();
        if (now === 'slow') {
          underway?.left();
          return new Promise((done) => (answers = done));
        }
        if (now === 'nothing') return { result: 'unanswered', words: 'TEST no answer', presses: [id] };
        holds.set(known([]));
        if (now === 'yes') return { result: 'accepted', filled: '0', price: null, orders: ['TEST'], protected: true };
        return { result: 'refused', code: 'TEST.no', words: 'TEST no' };
      },
    });
    await turn();
  });
  afterEach(() => {
    review.own = false;
    expect(says).toEqual([]);
  });
  const confirm = () => at('dialog button.primary:not(:disabled)');
  /** Whoever pressed confirms it and puts the window away once the exchange has spoken. */
  const goes = async (press: () => Promise<unknown>, how: (typeof says)[number], meanwhile?: () => Promise<unknown>) => {
    says.push(how);
    await press();
    // Its button wakes a moment after the review is there.
    for (let i = 0; i < 100 && !confirm(); i++)
      await act(async () => void (await vi.advanceTimersByTimeAsync(50), await new Promise(setImmediate)));
    expect(confirm()).not.toBeNull();
    await click(confirm());
    await turn();
    expect(says).toEqual([]);
    await meanwhile?.();
    // What went wrong stands at the foot of the desk, and only a first receipt is still a window. Not by Escape: two within 80 ms are one press to it.
    const receipt = at('dialog [aria-label="Dismiss"]');
    if (receipt) await click(receipt);
    expect(at('dialog')).toBeNull();
  };
  const submit = (where: () => HTMLElement) => () => act(async () => where().querySelector('form')!.requestSubmit());
  /** The exchange has shown the first order: nothing waits any more. */
  const arrived = () => act(async () => holds.set(known([])));
  const away = async () => {
    await list('ETH');
    await list('BTC');
  };

  // Catches: the order that may have arrived standing there as unsent because the exchange said no to a later one.
  it.each(['no', 'no at once'] as const)('stays gone when the later one gets %s', async (no) => {
    await halfWritten();
    await goes(submit(main), 'nothing');
    await arrived();
    await away();
    expect(field('Size')!.value).not.toBe('37');
    await goes(() => click(at('[data-close]')), no);
    await away();
    expect(field('Size')!.value).not.toBe('37');
    expect(main().querySelector('.keptDraft')).toBeNull();
  });

  // Catches: what somebody typed for a second order lost with the no to it, because it stood in the ticket since the first one.
  it('gives back the second one, and in the other ticket nothing of the first', async () => {
    await act(async () => desk.set({ twin: true }));
    await type('Size', '237');
    await type('Size', '321', twin());
    await goes(submit(main), 'nothing');
    await arrived();
    await goes(submit(twin), 'no');
    await away();
    expect(field('Size')!.value).not.toBe('237');
    expect(field('Size', twin())!.value).toBe('321');
  });

  it('gives back the same order asked for once more, when that one is refused', async () => {
    await halfWritten();
    await goes(submit(main), 'nothing');
    await arrived();
    // It may be there: its ticket is free, and the same one has to be written again.
    expect(field('Size')!.value).toBe('');
    await halfWritten();
    await goes(submit(main), 'no');
    await away();
    expectHalfWritten();
  });

  // Catches: a desk locked behind the review while a slow exchange thinks, or an order on its way standing there again as unsent.
  it('goes on while the exchange is slow, and gives the order back only once that said no', async () => {
    await act(async () => byHand.set(known({ sent: 3 })));
    await halfWritten();
    says.push('slow');
    await submit(main)();
    for (let i = 0; i < 100 && !confirm(); i++)
      await act(async () => void (await vi.advanceTimersByTimeAsync(50), await new Promise(setImmediate)));
    await click(confirm());
    await act(async () => vi.advanceTimersByTimeAsync(900));
    expect(at('dialog')).not.toBeNull();
    await act(async () => vi.advanceTimersByTimeAsync(200));
    expect(at('dialog')).toBeNull();
    expect(at('.sentGood')!.textContent).toContain('sent, waiting for the exchange…');
    await away();
    expect(field('Size')!.value).not.toBe('37');
    // Another review is open by the time it answers, and stays open.
    await click(at('[data-close]'));
    expect(at('dialog')).not.toBeNull();
    holds.set(known([]));
    await act(async () => answers({ result: 'refused', code: 'TEST.no', words: 'TEST no' }));
    expect(at('dialog')).not.toBeNull();
    expect(at('.sentOne[role=alert]')!.textContent).toContain('TEST no');
    await click(at('dialog [aria-label="Close"], dialog [aria-label="Dismiss"]'));
    await away();
    expectHalfWritten();
  });

  // Catches: the yes to a slow order emptying the next one under somebody's hand, so that "0.05" ends up as "5", or the sent one still standing there to be sent again.
  it.each(['accepted', 'refused'] as const)('leaves the next order alone when a slow one is %s', async (result) => {
    await act(async () => byHand.set(known({ sent: 3 })));
    await halfWritten();
    says.push('slow');
    await submit(main)();
    for (let i = 0; i < 100 && !confirm(); i++)
      await act(async () => void (await vi.advanceTimersByTimeAsync(50), await new Promise(setImmediate)));
    await click(confirm());
    await act(async () => vi.advanceTimersByTimeAsync(1100));
    expect(at('dialog')).toBeNull();
    expect(field('Size')!.value, 'the ticket is free as soon as the window has left').toBe('');
    await type('Size', '0.05');
    holds.set(known([]));
    await act(async () =>
      answers(
        result === 'accepted'
          ? { result, filled: '37', price: '100', orders: ['TEST'], protected: true }
          : { result, code: 'TEST.no', words: 'TEST no' },
      ),
    );
    await turn();
    expect(field('Size')!.value).toBe('0.05');
    await away();
    expect(field('Size')!.value).toBe('0.05');
  });

  it('gives back a first order that is refused, whether or not it left', async () => {
    await halfWritten();
    for (const no of ['no', 'no at once'] as const) {
      await goes(submit(main), no);
      await away();
      expectHalfWritten();
    }
  });

  describe('with something typed in two tickets', () => {
    const own = () => [side(twin()), field('Size', twin())!.value];
    beforeEach(async () => {
      await act(async () => desk.set({ twin: true }));
      await halfWritten();
      await type('Size', '321', twin());
    });

    // Catches: an order that goes through emptying the other ticket too, at once or after a look at another market (#20989).
    it('one that goes through empties only its own ticket', async () => {
      await goes(submit(twin), 'yes');
      const check = () => {
        expectHalfWritten();
        expect(field('Size', twin())!.value).not.toBe('321');
        expect(twin().querySelector('.keptDraft')).toBeNull();
      };
      check();
      await away();
      check();
      // The one that stayed is a whole order still, and goes out as it was typed.
      await goes(submit(main), 'yes');
      await away();
      expect(document.querySelector('.keptDraft')).toBeNull();
      expect(field('Size')!.value).not.toBe('37');
    });

    // Catches: a ticket sent with the size it proposed itself, which has nothing typed to be known by, emptying the other one.
    it('one from a ticket that nobody typed in leaves the other alone too', () => {
      const drafts = makeDrafts(),
        order = partial<Draft>({ do: 'open', market: 'BTC-PERP' });
      drafts.keep('BTC-PERP', 'other', partial<KeptDraft>({ at: 1 }));
      drafts.asks(order, 'proposed', null);
      drafts.sends('press', order);
      drafts.leaves('BTC-PERP', 'press');
      drafts.went('BTC-PERP', 'press', order);
      expect(drafts.read('BTC-PERP', 'other')).not.toBeNull();
      expect([drafts.emptied('BTC-PERP', 'proposed'), drafts.emptied('BTC-PERP', 'other')]).toEqual([order, null]);
    });

    // Catches: an order nobody has answered taking the other ticket's along, or being offered again itself.
    it('one that waits for its answer keeps only its own ticket out of reach', async () => {
      await goes(submit(main), 'nothing');
      await type('Size', '322', twin());
      await away();
      expect(own()).toEqual(['Buy / Long', '322']);
      expect(field('Size')!.value).not.toBe('37');
      await arrived();
      await away();
      expect(own()).toEqual(['Buy / Long', '322']);
      expect(field('Size')!.value).not.toBe('37');
    });

    // Catches: a ticket behind a tab that missed its own order going through, because one from the other ticket did too before it was back.
    it('a ticket that was hidden when its order went through is empty when it is back', async () => {
      await goes(submit(main), 'yes', () => act(async () => desk.set({ hidden: true })));
      await goes(submit(twin), 'yes');
      await act(async () => desk.set({ hidden: false }));
      expect(field('Size')!.value).not.toBe('37');
      expect(field('Size', twin())!.value).not.toBe('321');
    });

    // Catches: an order that can't be told apart leaving a ticket that may be the one it was typed in.
    it('an order that no ticket asked for still empties both', async () => {
      await goes(() => click(at('[data-close]')), 'yes');
      const check = () => {
        expect(field('Size')!.value).not.toBe('37');
        expect(field('Size', twin())!.value).not.toBe('321');
        expect(document.querySelector('.keptDraft')).toBeNull();
      };
      check();
      await away();
      check();
    });
  });
});
