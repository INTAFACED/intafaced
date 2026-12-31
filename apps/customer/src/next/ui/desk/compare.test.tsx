// @vitest-environment happy-dom
/** The desk's search compares two coins as Home does. Either opens here, and one press leads back to the comparison and to the market of before. TEST figures. */
import './no-owner-stacks.testkit.ts';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { beside } from '../../base/windows.ts';
import { cell } from '../../live/cell.ts';
import type { Account, Draft, Fill, Known, Market, Order, Plug, Position, Quote, Reviewed, Who } from '../../plug.ts';
import type { Asset, Figures, MarketsPart } from '../../plug/markets.ts';
import { useShell } from './core.tsx';

vi.mock('./ChartPreview', () => ({ ChartPreview: () => null, usePreviewMarket: () => null }));
const DESK = vi.hoisted(() => ({ desks: { all: [] }, desk: { boxes: {}, tree: null }, undo: null, redo: null }));
vi.mock('./boxes/Boxes', () => ({
  Bench: ({ children }: { children: ReactNode }) => <>{children}</>,
  Bolder: () => null,
  parts: [],
  useBench: () => ({ store: {}, hand: {} }),
  useDesk: () => DESK,
  Desk: () => {
    const { review, market, go } = useShell();
    return (
      <>
        <output>{market}</output>
        <div data-box="chart2">
          <section className="chart" data-market="ETH-PERP">
            <canvas tabIndex={0} />
          </section>
        </div>
        <button type="button" data-review onClick={() => review({ ...buy, market })} />
        <input aria-label="Amount" />
        <button type="button" data-sol onClick={() => go('desk', 'SOL-PERP')} />
      </>
    );
  },
}));
vi.mock('./boxes/desks', () => ({ charts: () => [], COUNTS: [] }));
vi.mock('./boxes/DeskBar', () => ({ DeskBar: () => null, useCharts: () => () => {} }));
vi.mock('./boxes/words', () => ({ useBeside: () => null, useDeskWords: () => () => null }));
vi.mock('./boxes/Rooms', () => ({ Rooms: () => null }));
vi.mock('./after', () => ({ Pulse: () => null }));
vi.mock('./Moved', () => ({ LeftToday: () => null }));
vi.mock('./parts/ActivityNotice', () => ({ ActivityNotice: () => null }));
vi.mock('./parts/Exposure', () => ({ Exposure: () => null }));
vi.mock('../glass/wake.ts', () => ({ useWake: () => {} }));

import Desktop from './index.tsx';
// The desk asks for these when they are needed. Here only the desk is on trial, and not how fast this machine reads files.
import './Commands.tsx';
import '../glass/stage-told.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(fields: Partial<T>) => fields as T,
  known = <T,>(value: T): Known<T> => ({ is: 'known', at: Date.now(), value }),
  buy = partial<Extract<Draft, { do: 'open' }>>({
    do: 'open',
    kind: 'market',
    side: 'long',
    size: { of: 'quote', amount: '100' } as never,
    stop: 'none',
    target: 'none',
  }),
  COINS = [
    ['BTC', 'Bitcoin', '0.01'],
    ['ETH', 'Ethereum', '0.03'],
    ['SOL', 'Solana', '-0.02'],
  ] as const,
  assets = COINS.map(([id, name]) =>
    partial<Asset>({ id, symbol: id, name, group: 'crypto', main: `${id}-PERP`, markets: [`${id}-PERP`], own: null }),
  ),
  send = vi.fn(),
  free = { equity: '1000', free: '900', marginUsed: '100' },
  reviews = vi.fn(async (draft: Draft) =>
    partial<Reviewed>({
      id: 'TEST',
      draft,
      words: 'TEST',
      until: Date.now() + 30_000,
      preview: {
        size: '0.001',
        effect: 'opens',
        problems: [],
        price: '50000',
        worst: '45000',
        fee: '0.03',
        liquidation: { before: null, after: null },
        before: free,
        after: free,
      } as never,
    }),
  ),
  figures = (days: readonly string[], weeks: readonly string[] = ['0.05', '0.05', '0.05']) =>
    known({
      rows: Object.fromEntries(
        COINS.map(([id], i) => [
          id,
          partial<Figures>({
            day: days[i]!,
            week: weeks[i]!,
            month: '0.1',
            quarter: '0.2',
            usual: '0.02',
            times: '1',
            volume: '9000',
            counts: true,
          }),
        ]),
      ),
      groups: [],
    }),
  board = cell(figures(COINS.map(([, , day]) => day))),
  scope = cell<string | null>(known('first')),
  plug = partial<Plug>({
    mode: 'test',
    noticeScope: scope,
    who: cell<Who>(known(partial<Who>({ as: 'person', name: 'Test' }))),
    markets: cell<readonly Market[]>(
      known(
        COINS.map(([base, name]) =>
          partial<Market>({
            id: `${base}-PERP`,
            base,
            name,
            kind: 'perp',
            open: true,
            group: 'crypto',
            quote: 'USDC',
            priceStep: () => '1',
            sizeStep: '0.0001',
          }),
        ),
      ),
    ),
    quotes: cell<Readonly<Record<string, Quote>>>(known({})),
    account: cell<Account>(),
    positions: cell<readonly Position[]>(known([])),
    orders: cell<readonly Order[]>(known([])),
    dangers: cell(known([])),
    holds: cell(known([])),
    fills: cell<readonly Fill[]>(known([])),
    holdings: cell(known([])),
    watchlist: { ...cell<readonly string[]>(known([])), set: () => {} },
    quote: () => cell<Quote>(),
    book: () => cell(),
    trades: cell(known([])),
    events: cell(known([])) as never,
    say: () => ({ draft: null, parts: [], problems: [], next: [] }),
    preview: () => ({ problems: [] }) as never,
    whatIf: () => ({ equity: null, openProfit: '0', free: null, positions: [] }) as never,
    review: reviews as never,
    send,
    daily: partial<MarketsPart>({
      assets: cell(known(assets)),
      asset: (id: string) => cell(known(assets.find((a) => a.id === id || a.main === id) ?? null)) as never,
      find: () => [],
      board: board as never,
      lists: cell(known([])) as never,
      inbox: cell(known([])) as never,
      alerts: { ...cell(known({ list: [] })), ways: cell(known([])) } as never,
    }),
  });

let root: Root;
beforeEach(async () => {
  localStorage.clear();
  vi.clearAllMocks();
  scope.set(known('first'));
  board.set(figures(COINS.map(([, , day]) => day)));
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  await act(async () => root.render(<Desktop plug={plug} version={1} at={{ room: 'desk', market: 'BTC-PERP' }} />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  expect(send).not.toHaveBeenCalled();
});

const field = () => document.querySelector<HTMLInputElement>('dialog[open] input[role=combobox]'),
  title = () => document.querySelector('.inkAnswer > b')?.textContent ?? null,
  market = () => document.querySelector('output')!.textContent,
  back = () => document.querySelector<HTMLButtonElement>('[data-goes=comparison]'),
  button = (words: string) =>
    [...document.querySelectorAll<HTMLButtonElement>('.inkBoth button')].find((b) => b.textContent!.startsWith(words))!,
  press = (key: string, more: KeyboardEventInit = {}) =>
    act(
      async () =>
        void (document.activeElement ?? document.body).dispatchEvent(
          new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }),
        ),
    ),
  stands = (what: () => void) => vi.waitFor(() => act(async () => what()), { timeout: 8000 }),
  BETTER = 'Ethereum did better than Bitcoin in 24 hours',
  search = async (words: string) => {
    await press('k', { ctrlKey: true });
    await stands(() => expect(field()).toBeTruthy());
    await stands(() => expect(document.querySelector('.cmdPanel')).toBeTruthy());
    await act(async () => {
      const el = field()!;
      el.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, words);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  },
  compares = async (words = 'compare btc eth') => {
    await search(words);
    await stands(() => expect(title()).toBe(BETTER));
  };

// Catches: after Escape the next key acts on the desk market instead of the chart that opened Search.
test('Search returns the keyboard to the same chart only while it still shows the same listing', async () => {
  const canvas = document.querySelector('canvas')!;
  await act(async () => canvas.focus());
  await search('');
  expect(document.activeElement).toBe(field());
  await press('Escape');
  expect(field()).toBeNull();
  expect(document.activeElement).toBe(canvas);

  await search('');
  canvas.closest<HTMLElement>('.chart')!.dataset.market = 'SOL-PERP';
  await press('Escape');
  expect(field()).toBeNull();
  expect(document.activeElement).not.toBe(canvas);
});

const size = () => document.querySelector<HTMLInputElement>('[data-label="Size"] input')!;
function beginSize() {
  const panel = document.createElement('section');
  panel.className = 'ticket';
  panel.dataset.market = 'BTC-PERP';
  panel.innerHTML = '<form class="orderForm"><label data-label="Size"><input inputmode="decimal"></label></form>';
  document.querySelector('.workArea')!.append(panel);
  const input = size();
  input.value = '12345';
  input.focus();
  return input;
}

// Catches: Escape dropping the cursor from the draft, or replacing the entire number on the next keystroke.
test('Escape restores the ticket selection and caret without changing the draft', async () => {
  const input = beginSize();
  for (const [start, end] of [
    [1, 4],
    [2, 2],
  ] as const) {
    input.setSelectionRange(start, end, 'backward');
    await search('');
    input.setSelectionRange(0, 0);
    await press('Escape');
    expect(document.activeElement === input).toBe(true);
    expect(input.value).toBe('12345');
    expect([input.selectionStart, input.selectionEnd]).toEqual([start, end]);
    if (start !== end) expect(input.selectionDirection).toBe('backward');
  }
  expect(reviews).not.toHaveBeenCalled();
});

// Catches: putting the next number in a different draft or taking focus from an explicit destination.
test.each(['listing', 'account', 'replaced', 'value', 'hidden', 'label', 'destination'])(
  'Search leaves the old ticket alone after a change of %s',
  async (why) => {
    const input = beginSize();
    if (why === 'destination') {
      await compares();
      await act(async () => button('Open BTC').click());
    } else {
      await search('');
      if (why === 'listing') input.closest<HTMLElement>('.ticket')!.dataset.market = 'ETH-PERP';
      if (why === 'account') await act(async () => scope.set(known('second')));
      if (why === 'replaced') input.replaceWith(input.cloneNode());
      if (why === 'value') input.value = '678';
      if (why === 'hidden') input.closest<HTMLElement>('.ticket')!.hidden = true;
      if (why === 'label') input.closest<HTMLElement>('[data-label]')!.dataset.label = 'Close';
      await press('Escape');
    }
    expect(field()).toBeNull();
    expect(document.activeElement?.closest('.ticket')).toBeNull();
    expect(input.value).toBe(why === 'value' ? '678' : '12345');
  },
);

// Catches: restoring an independent chart over an explicit destination from Search.
test('opening a comparison result leaves the keyboard off the old chart', async () => {
  const canvas = document.querySelector('canvas')!;
  await act(async () => canvas.focus());
  await compares();
  await act(async () => button('Open BTC').click());
  await stands(() => expect(field()).toBeNull());
  expect(document.activeElement).not.toBe(canvas);
});

// Catches: "No matches" on the desk for what Home and Markets answer.
test.each(['compare btc eth', 'btc vs eth', 'Which did better, btc or eth?'])('answers “%s” as Home does', async (words) => {
  await compares(words);
  const said = document.querySelector('.inkAnswer')!.textContent;
  expect(said).toContain('BTC +1.0%, ETH +3.0%');
  expect(said).toContain('Nothing is ordered.');
});

// Catches: "this week" answered with who did better in the last day.
test('the time that was asked about decides who did better', async () => {
  board.set(figures(['0.01', '0.03', '0'], ['0.08', '0.02', '0']));
  await search('which did better this week, btc or eth?');
  await stands(() => expect(title()).toBe('Bitcoin did better than Ethereum in a week'));
  expect(document.querySelector('.inkBoth button')!.textContent).toContain('Open BTC');
});

// Catches: a detached ticket before the selected market receiving the desk's Enter.
test('after comparison only the unique visible ticket for that exact market can take Enter', async () => {
  const ticket = (id: string, visible = true) => {
    const panel = document.createElement('section');
    panel.className = 'ticket';
    panel.dataset.market = id;
    const form = document.createElement('form');
    form.className = 'orderForm';
    panel.append(form);
    document.querySelector('.workArea')!.append(panel);
    Object.defineProperty(form, 'getClientRects', { value: () => (visible ? [{}] : []) });
    return { panel, submit: vi.spyOn(form, 'requestSubmit').mockImplementation(() => {}) };
  };
  const btc = ticket('BTC-PERP');
  const spot = ticket('ETH-SPOT');
  const hidden = ticket('ETH-PERP', false);
  const eth = ticket('ETH-PERP');
  await compares();
  await press('Enter');
  expect(market()).toBe('ETH-PERP');
  expect(eth.submit).not.toHaveBeenCalled();
  await press('Enter', { repeat: true });
  expect(eth.submit).not.toHaveBeenCalled();
  await press('Enter');
  expect(eth.submit).toHaveBeenCalledTimes(1);
  const other = ticket('ETH-PERP');
  await press('Enter');
  expect(other.submit).not.toHaveBeenCalled();
  expect(eth.submit).toHaveBeenCalledTimes(1);
  // Catches: the two matching tickets live in different documents. Enter must still refuse to choose.
  const room = () => {
    const win = Object.assign(new EventTarget(), { document: document.implementation.createHTMLDocument('Trading') }) as Window;
    win.document.body.className = 'deskWindow';
    beside.add(win);
    return win;
  };
  const popup = room(),
    detached = room();
  try {
    popup.document.body.append(other.panel);
    await press('Enter');
    expect(other.submit).not.toHaveBeenCalled();
    expect(eth.submit).toHaveBeenCalledTimes(1);
    detached.document.body.append(eth.panel);
    await press('Enter');
    expect(other.submit).not.toHaveBeenCalled();
    expect(eth.submit).toHaveBeenCalledTimes(1);
    eth.panel.remove();
    await press('Enter');
    expect(other.submit).toHaveBeenCalledTimes(1);
  } finally {
    beside.delete(popup);
    beside.delete(detached);
    other.panel.remove();
    eth.panel.remove();
  }
  await press('Enter');
  expect(hidden.submit).not.toHaveBeenCalled();
  expect(spot.submit).not.toHaveBeenCalled();
  expect(btc.submit).not.toHaveBeenCalled();
  await press('Escape');
  await stands(() => expect(title()).toBe(BETTER));
  await press('Enter', { ctrlKey: true });
  expect(market()).toBe('BTC-PERP');
  await press('Enter');
  expect(btc.submit).toHaveBeenCalledTimes(1);
}, 20_000);

// Catches: Enter doing nothing on the answer, no way back to it, and the market of before gone.
test('Enter opens the first, Escape leads out of the review and then back to the comparison, its market and its field', async () => {
  await compares();
  await press('Enter');
  expect(market()).toBe('ETH-PERP');
  expect(field()).toBeNull();
  const amount = document.querySelector<HTMLInputElement>('[aria-label=Amount]')!;
  await act(async () => {
    amount.focus();
    document.querySelector<HTMLButtonElement>('[data-review]')!.click();
  });
  await stands(() => expect(document.querySelector('dialog[open]')?.textContent).toContain('Review · Buy ETH futures'));
  // while the review is open Escape is its own
  await act(async () =>
    document.querySelector<HTMLDialogElement>('dialog[open]')!.dispatchEvent(new Event('cancel', { cancelable: true })),
  );
  await stands(() => expect(document.querySelector('dialog[open]')).toBeNull());
  expect(market()).toBe('ETH-PERP');
  expect(document.activeElement).toBe(amount);
  await press('Escape');
  await stands(() => expect(title()).toBe(BETTER));
  expect(field()!.value).toBe('compare btc eth');
  expect(document.activeElement).toBe(field());
  expect(market()).toBe('BTC-PERP');
  expect(back()).toBeNull();
}, 20_000);

test('a press opens either of the two, and one press in the foot leads back', async () => {
  await compares('btc vs eth');
  await act(async () => button('Open BTC').click());
  expect(market()).toBe('BTC-PERP');
  expect(back()!.textContent).toBe('Back to BTC and ETH Esc');
  await act(async () => back()!.click());
  await stands(() => expect(title()).toBe(BETTER));
  // back where they began, so nothing leads there any more
  expect(back()).toBeNull();
  await press('Enter', { ctrlKey: true });
  expect(market()).toBe('BTC-PERP');
  await act(async () => back()!.click());
  await stands(() => expect(title()).toBe(BETTER));
  await act(async () => button('Open ETH').click());
  expect(market()).toBe('ETH-PERP');
}, 20_000);

// Catches: a way back that still stands over a market somebody chose otherwise.
test('another market ends it', async () => {
  await compares();
  await press('Enter');
  expect(back()).toBeTruthy();
  await act(async () => document.querySelector<HTMLButtonElement>('[data-sol]')!.click());
  expect(market()).toBe('SOL-PERP');
  expect(back()).toBeNull();
  await press('Escape');
  expect(field()).toBeNull();
  expect(market()).toBe('SOL-PERP');
});

// Catches: a price that turns the answer round while a hand is on its way, so that Enter opens the other one.
test('what Enter opens stays, also when the other one takes the lead', async () => {
  await compares();
  await act(async () => board.set(figures(['0.09', '0.03', '0'])));
  expect(title()).toBe('Bitcoin did better than Ethereum in 24 hours');
  expect(document.querySelector('.inkBoth button')!.textContent).toContain('Open ETH');
  await press('Enter');
  expect(market()).toBe('ETH-PERP');
});
