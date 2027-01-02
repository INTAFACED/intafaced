// @vitest-environment happy-dom
/** What the desk says of an order whose answer came late, beside everything else it says. TEST figures. */
import './no-owner-stacks.testkit.ts';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cell } from '../../live/cell.ts';
import type { Account, Draft, Fill, Known, Market, Order, Plug, Position, Quote, Told, Who } from '../../plug.ts';
import { leftFor } from '../columns/left.ts';
import { useShell } from './core.tsx';

const review: Draft = { do: 'close', kind: 'market', market: 'BTC-PERP', share: '1' };
vi.mock('./boxes/Boxes', () => ({
  Bench: ({ children }: { children: ReactNode }) => <>{children}</>,
  Bolder: () => null,
  useBench: () => ({ store: { read: () => ({ desk: { boxes: {} } }), show: () => {}, add: () => {} } }),
  Desk: () => {
    const shell = useShell();
    return (
      <>
        <button type="button" data-review onClick={() => shell.review(review)} />
        <button type="button" data-tell onClick={() => shell.tell('Size 50%', true)} />
      </>
    );
  },
}));
vi.mock('./boxes/DeskBar', () => ({ DeskBar: () => null }));
vi.mock('./boxes/Rooms', () => ({ Rooms: () => null }));
vi.mock('./Commands', () => ({
  AGAIN: '',
  Commands: () => null,
  useLook: () => ({ look: vi.fn(), busy: false, message: '' }),
  useDeskReader: () => ({ read: () => null, watch: () => () => {} }),
}));
vi.mock('./Review', () => ({
  Review: ({ close }: { close: () => void }) => <button type="button" data-puts-away onClick={close} />,
  Edit: () => null,
  EditMargin: () => null,
  PastReceipt: () => null,
  Risk: () => null,
}));
vi.mock('./Workspace', () => ({ KeyGuide: () => null, Keys: () => null, DeskKeys: () => null }));
vi.mock('./after', () => ({ Pulse: () => null }));
vi.mock('./Moved', () => ({ LeftToday: () => null }));
vi.mock('./parts/ActivityNotice', () => ({ ActivityNotice: () => null }));

import Desktop from './index.tsx';
// The desk asks for it once it stands. Here it is there already.
import './SentLine.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(fields: Partial<T>) => fields as T;
const known = <T,>(value: T): Known<T> => ({ is: 'known', at: 1, value });
const market = (base: string): Market =>
  partial<Market>({
    id: `${base}-PERP`,
    base,
    name: base,
    kind: 'perp',
    open: true,
    group: 'crypto',
    quote: 'USDC',
    priceStep: () => '1',
    sizeStep: '0.0001',
  });
const START = Date.parse('2026-12-28T00:00:00Z');
const NEVER = 'What was sent in ETH never reached the exchange, and it can’t any more. You can send it again.',
  BARE = 'Your order did reach the exchange. Its stop at 3,000 did not stand there. Check the protection of your ETH.';
const told = (more: Partial<Told> = {}): Told => ({ market: 'ETH-PERP', at: Date.now(), words: NEVER, reached: false, ...more });

const became = cell<readonly Told[]>(known([]));
const noticeScope = cell<string | null>(known('desk'));
const plug = partial<Plug>({
  noticeScope,
  mode: 'test',
  who: cell<Who>(known(partial<Who>({ as: 'person', name: 'Test' }))),
  markets: cell<readonly Market[]>(known([market('BTC'), market('ETH')])),
  quotes: cell<Readonly<Record<string, Quote>>>(known({})),
  account: cell<Account>(),
  positions: cell<readonly Position[]>(known([])),
  orders: cell<readonly Order[]>(known([])),
  holds: cell(known([])),
  became,
  fills: cell<readonly Fill[]>(known([])),
  holdings: cell(known([])),
  watchlist: { ...cell<readonly string[]>(known([])), set: () => {} },
  quote: () => cell<Quote>(),
  book: () => cell(),
  trades: cell(known([])),
  preview: vi.fn(),
  send: vi.fn(),
});

let root: Root, host: HTMLElement;
const open = async () => {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => root.render(<Desktop plug={plug} version={1} at={{ room: 'desk', market: 'BTC-PERP' }} here={() => {}} />));
};
const shut = () => act(async () => root.unmount());
const pass = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));
const press = (what: string) => act(async () => host.querySelector<HTMLButtonElement>(what)!.click());
const comes = (all: readonly Told[]) => act(async () => became.set(known(all)));
/** In passing over the desk, and in the line at its foot until somebody has read it. */
const said = () => [
  ...[...host.querySelectorAll('.notice')].map((one) => one.textContent),
  ...[...host.querySelectorAll('.sentOne[role=alert] .sentWords')].map((one) => one.textContent),
];

beforeEach(() => {
  vi.useFakeTimers({ now: (clock += 3_600_000), toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  became.set(known([]));
  // As wide as the laptop: two of them are read beside each other.
  window.innerWidth = 1710;
});
/** Each test an hour later, so that what an earlier one read is another answer. */
let clock = START;
afterEach(async () => {
  await shut();
  document.body.innerHTML = '';
  vi.useRealTimers();
});

// Catches: an answer that came while another order was being reviewed, marked as said and never said.
test('news of a lost order that comes while another one is being reviewed is there when that window closes', async () => {
  await open();
  await press('[data-review]');
  await pass(100);
  await comes([told()]);
  await pass(60_000);
  await press('[data-puts-away]');
  expect(said()).toEqual([NEVER]);
});

// Catches: "Its stop did not stand there", shown as good news and gone after four and a half seconds.
test('an order that arrived without its stop is said until somebody has read it', async () => {
  await open();
  await pass(100);
  await comes([told({ words: BARE, reached: true, whole: false })]);
  await pass(60_000);
  expect(said()).toEqual([BARE]);
});

// Catches: the news taken away by the next word of the desk, such as the size that a key has just set.
test('a passing word of the desk stands beside the news and goes without it', async () => {
  await open();
  await pass(100);
  await comes([told()]);
  await press('[data-tell]');
  expect(said()).toEqual(['Size 50%', NEVER]);
  await pass(5_000);
  expect(said()).toEqual([NEVER]);
});

// Catches: a desk that opens without a word about the order that was lost before it did.
test('an answer from before the desk was opened is still said, each one until it is closed, and then on no page any more', async () => {
  const [eth, btc] = [
    told({ at: Date.now() - 600_000 }),
    told({ market: 'BTC-PERP', at: Date.now() - 900_000, words: 'TEST BTC never arrived.' }),
  ];
  became.set(known([eth, btc, told({ at: Date.now() - 2 * 86_400_000, words: 'TEST two days old' })]));
  await open();
  await pass(100);
  expect(said()).toEqual([NEVER, btc.words]);
  await press('.sentSeen');
  expect(said()).toEqual([btc.words]);
  expect(leftFor(plug).isHeard(eth)).toBe(true);
  await shut();
  await open();
  expect(said()).toEqual([btc.words]);
});

// Catches: news read on Home in another tab that stays on the desk, and what that tab had kept wiped by the next thing read here.
test('what was read in another tab is read here, and neither tab forgets what the other one kept', async () => {
  await open();
  await pass(100);
  const [eth, btc] = [told(), told({ market: 'BTC-PERP', words: 'TEST BTC never arrived.' })];
  await comes([eth, btc]);
  const other = { [`told:${eth.market}:${eth.at}`]: Date.now() + 86_400_000 };
  localStorage.setItem('glass:left:desk', JSON.stringify(other));
  await act(async () => window.dispatchEvent(new StorageEvent('storage', { key: 'glass:left:desk' })));
  expect(said()).toEqual([btc.words]);
  localStorage.setItem('glass:left:desk', JSON.stringify({ ...other, 'told:SOL-PERP:1': Date.now() + 86_400_000 }));
  await press('.sentSeen');
  expect(said()).toEqual([]);
  expect(Object.keys(JSON.parse(localStorage.getItem('glass:left:desk')!))).toEqual(
    expect.arrayContaining(['told:SOL-PERP:1', `told:${btc.market}:${btc.at}`]),
  );
});

// Catches: an order that needs nobody standing over the desk until it is closed by hand.
test('an order that arrived whole is said in passing', async () => {
  await open();
  await pass(100);
  const words = 'Your order did reach the exchange and rests there: 1 ETH at 3,000.';
  await comes([told({ words, reached: true, whole: true })]);
  expect(said()).toEqual([words]);
  await pass(5_000);
  expect(said()).toEqual([]);
});

// Catches: the same order timestamp on two accounts hiding one of their notices on a desk that stays open.
test('the mounted desk follows the account, including the interval before the next one is known', async () => {
  const answer = told();
  localStorage.setItem('glass:left', JSON.stringify({ [`told:${answer.market}:${answer.at}`]: Date.now() + 86_400_000 }));
  await open();
  await comes([answer]);
  expect(said()).toEqual([NEVER]);
  await press('.sentSeen');
  expect(said()).toEqual([]);
  const switchTo = (name: string | null) => act(async () => noticeScope.set(known(name)));
  await switchTo(null);
  expect(said()).toEqual([NEVER]);
  await switchTo('second');
  expect(said()).toEqual([NEVER]);
  await act(async () => window.dispatchEvent(new StorageEvent('storage', { key: 'glass:left:desk' })));
  expect(said()).toEqual([NEVER]);
  await switchTo('desk');
  expect(said()).toEqual([]);
  localStorage.removeItem('glass:left');
});

// Catches: an order confirmation staying on the desk during an account change.
test('passing news ends with its account', async () => {
  await open();
  await pass(100);
  const words = 'TEST order arrived.';
  await comes([told({ words, reached: true, whole: true })]);
  expect(said()).toEqual([words]);
  await act(async () => noticeScope.set(known('second')));
  expect(said()).toEqual([]);
  await act(async () => noticeScope.set(known('desk')));
  expect(said()).toEqual([]);
});
