// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import { TestSessionProvider } from '../../../session';
import type { VenueBookRead } from '@intafaced/contracts/trade-venue-door';
import type { ProtectionRequest, TriggerMoveRequest, VenueFill, VenueMarket, VenueOrder, VenuePosition, VenueUp } from '../../venue-api';
import type { ActionResult, RunAction, VenueAccount } from '../../venue/VenueKit';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { PanelRowsProvider } from '../perps/panel-market';
import { SummitMode } from '../summit/summit-context';
import { acceptedMoves } from './accepted-moves';
import { Blotter } from './VenueBlotter';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const AT = '2026-12-19T10:00:00.000Z';
type Answer = 'accepted' | 'refused' | 'lost' | 'lost but there';
let turn = 0;
let owner = '';
let markets: VenueMarket[];
let positions: VenuePosition[];
let orders: VenueOrder[];
let fills: VenueFill[];
let book: Pick<VenueBookRead['value'], 'symbol' | 'bids' | 'asks'> | null;
let answers: Answer[];
let placesAnew: boolean;
let newStands: boolean;
let takes: () => void;
let picks: string[];
const moves: TriggerMoveRequest[] = [];
const stops: ProtectionRequest[] = [];
let sent = 0;
let runs: Parameters<RunAction>[0][];
let filled: 'filled' | 'unfilled' | 'lost' | 'on its way';
let cancels: 'taken' | 'refused' | 'too late';
let host: HTMLDivElement;
let root: Root;

const prepared = (venueClientOrderId: string) => ({
  digest: '0xTEST',
  nonce: '1',
  venueClientOrderId,
  signer: { role: 'owner', address: owner },
  typedData: { domain: {}, types: {}, primaryType: 'Order', message: {} },
});
const read = <T,>(value: T) => Promise.resolve({ ok: true as const, data: { asOf: AT, value } });
const api = {
  settlements: () => read([]),
  protections: () => Promise.resolve({ ok: true, data: { protections: [] } }),
  positions: () => read(positions),
  openOrders: () => read(orders),
  orderByClientId: () => read(null),
  accountSummary: () => read({ asset: 'USDC', equity: '3000' }),
  bestPrices: () => Promise.resolve({ ok: false, message: 'TEST no book' }),
  book: () => (book ? read(book) : Promise.resolve({ ok: false, message: 'TEST no book' })),
  preview: () => read({ venueFee: { known: true, value: { amount: '1', asset: 'USDC' } }, builderFee: { known: false, reason: 'TEST' } }),
  moveTrigger: (input: TriggerMoveRequest) => {
    moves.push(input);
    if (placesAnew) {
      const old = orders.find((o) => o.venueClientOrderId === input.venueClientOrderId);
      if (!old) return Promise.resolve({ ok: false, code: 'trade.trigger_not_resting', message: 'TEST gone' });
      const anew = { ...old, venueClientOrderId: '0xnew', trigger: { ...old.trigger!, price: input.triggerPrice } };
      const does = newStands ? 'cancel' : 'place';
      takes = () => {
        newStands = true;
        orders = does === 'place' ? [...orders.filter((o) => o.venueClientOrderId !== '0xnew'), anew] : orders.filter((o) => o !== old);
      };
      const next = does === 'place' ? 'call_again' : 'done';
      return Promise.resolve({ ok: true, data: { actionKey: does, does, next, prepared: prepared(input.venueClientOrderId) } });
    }
    return Promise.resolve({
      ok: true,
      data: { actionKey: `move:${moves.length}`, does: 'move', next: 'done', prepared: prepared(input.venueClientOrderId) },
    });
  },
  createProtection: (input: ProtectionRequest) => {
    stops.push(input);
    return Promise.resolve({
      ok: true,
      data: { actionKey: `stop:${stops.length}`, restsOn: 'venue', prepared: prepared(`0x${input.clientOrderId}`) },
    });
  },
  submit: () => {
    sent += 1;
    const answer = answers.shift() ?? 'accepted';
    if (answer === 'accepted' || answer === 'lost but there') takes();
    if (answer === 'lost' || answer === 'lost but there')
      return Promise.resolve({ ok: false, reason: 'uncertain', message: 'TEST no answer' });
    const outcome =
      answer === 'accepted'
        ? { definite: true, accepted: true, venueRef: null, order: null, asOf: AT }
        : { definite: true, accepted: false, refusal: { venueId: 'v', code: 'venue_rejected', detail: 'TEST no' }, asOf: AT };
    return Promise.resolve({ ok: true, data: { outcome } });
  },
};

beforeEach(async () => {
  vi.useFakeTimers({ now: Date.parse(AT) });
  acceptedMoves.clear();
  [placesAnew, newStands, takes] = [false, false, () => {}];
  turn += 1;
  owner = `0x${String(turn).padStart(40, '2')}`;
  const recorded = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });
  const [market, held, stop] = [
    recorded.markets[0]!,
    recorded.positions[0]!,
    recorded.orders.find((o) => o.trigger?.role === 'stop_loss')!,
  ];
  markets = ['AAA-PERP', 'BBB-PERP', 'CCC-PERP'].map((symbol) => ({ ...market, symbol, baseAsset: symbol.slice(0, 3), tickSize: '0.1' }));
  const position = (symbol: string, side: 'long' | 'short'): VenuePosition => ({
    ...held,
    symbol,
    side,
    size: '2',
    entryPrice: '1000',
    markPrice: '1000',
    unrealisedPnl: '0',
    liquidationPrice: { known: false },
  });
  positions = [position('AAA-PERP', 'long'), position('BBB-PERP', 'short'), position('CCC-PERP', 'long')];
  const rests = (id: string, symbol: string, side: 'buy' | 'sell', price: string): VenueOrder => ({
    ...stop,
    venueClientOrderId: id,
    symbol,
    side,
    amount: '2',
    remaining: '2',
    trigger: { ...stop.trigger!, price },
  });
  orders = [rests('0xa', 'AAA-PERP', 'sell', '900'), rests('0xb', 'BBB-PERP', 'buy', '1100')];
  [moves.length, stops.length, sent, answers, picks, runs, filled, cancels] = [0, 0, 0, [], [], [], 'filled', 'taken'];
  [fills, book] = [[], null];
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
  vi.useRealTimers();
});

const run: RunAction = (intent) => {
  runs.push(intent);
  const said = (order: VenueOrder | null): Promise<ActionResult> =>
    Promise.resolve({
      kind: 'outcome',
      outcome: { definite: true, accepted: true, venueRef: null, order, asOf: AT },
      reused: false,
      clientOrderId: '0xclose',
      nonce: '1',
    });
  if (intent.kind === 'cancel_orders') {
    const id = intent.orders[0]!.venueClientOrderId;
    const opens = orders.some((o) => o.venueClientOrderId === id && !o.reduceOnly);
    if (!opens || cancels !== 'refused') orders = orders.filter((o) => o.venueClientOrderId !== id);
    return opens && cancels !== 'taken'
      ? Promise.resolve({ kind: 'refused', code: undefined, message: 'TEST no', beforeWallet: true })
      : said(null);
  }
  if (filled === 'lost') return Promise.resolve({ kind: 'unknown', clientOrderId: '0xclose', nonce: '1' });
  if (filled === 'on its way') return new Promise(() => {});
  return said({ ...orders[0]!, trigger: null, status: filled === 'filled' ? 'filled' : 'canceled' });
};
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
async function draw() {
  const now = <T,>(value: T) => ({ data: { venueId: 'v', asOf: AT, value }, failure: null, reload: () => {} });
  const account: VenueAccount = {
    balances: now([]),
    openOrders: now(orders),
    fills: now(fills),
    positions: now(positions),
    approval: now('0'),
    reload: () => {},
  };
  const sign = () => Promise.resolve({ status: 'signed', signature: '0xTEST' });
  await act(async () =>
    root.render(
      <TestSessionProvider value={{ userId: 'u-1', api: {} }}>
        <TestVenueProvider wallet={{ status: 'connected', address: owner, guard: null, wallets: [], sign }} api={api as never}>
          <SummitMode.Provider value>
            <PanelRowsProvider value={{ market: 'AAA-PERP', pick: (symbol) => void picks.push(symbol), showAll: () => {} }}>
              <Blotter
                status={
                  {
                    venue: { id: 'v', displayName: 'TEST venue' },
                    builder: { feeBps: '1' },
                    cancelsPerAction: 1,
                    closeSlippageBps: 100,
                    test: true,
                  } as VenueUp
                }
                market={markets[0]!}
                perps={markets}
                owner={owner}
                account={account}
                run={run}
                onBreakeven={() => {}}
                breakevenBusy={false}
                breakevenNote={() => null}
                desk={{ onTrade: () => {} }}
              />
            </PanelRowsProvider>
          </SummitMode.Provider>
        </TestVenueProvider>
      </TestSessionProvider>,
    ),
  );
}
const row = (symbol: string) => host.querySelector<HTMLElement>(`tr[data-symbol="${symbol}"]`)!;
const price = () => host.querySelector<HTMLElement>('[data-testid="row-stop-price"]');
const pickedRow = () => price()?.closest('tr')?.dataset.symbol;
const note = () => host.querySelector('[data-testid="row-stop-note"]')?.textContent ?? null;
const sheet = () => document.querySelector<HTMLElement>('[data-testid="exit-line-review"]');
const confirmKey = () => [...sheet()!.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Confirm'))!;
const CODES: Record<string, string> = { s: 'KeyS', e: 'KeyE' };
async function press(key: string, { shift = false, repeat = false, on = document.activeElement as HTMLElement } = {}) {
  const event = new KeyboardEvent('keydown', {
    key,
    code: CODES[key] ?? key,
    shiftKey: shift,
    repeat,
    bubbles: true,
    cancelable: true,
  });
  await act(async () => void on.dispatchEvent(event));
  await pass(10);
}
async function pickUp(symbol: string) {
  row(symbol).focus();
  vi.spyOn(row(symbol), 'matches').mockImplementation(
    (selector) => selector.includes(':focus-visible') || HTMLElement.prototype.matches.call(row(symbol), selector),
  );
  await press('s');
}

// Catches: the keys moving another position's stop than the one picked up, or a short's stop moved the long's way.
it('with three positions, S and the arrows move the stop of the focused row alone, and one review sends it once', async () => {
  await draw();
  await pickUp('BBB-PERP');
  expect([pickedRow(), price()?.dataset.to, picks]).toEqual(['BBB-PERP', '1100', ['BBB-PERP']]);
  await press('ArrowDown', { shift: true });
  await press('ArrowDown', { repeat: true });
  expect(price()?.dataset.to).toBe('1098');
  await press('Enter');
  await press('Enter', { repeat: true, on: confirmKey() });
  expect([sheet()?.textContent?.includes('BBB'), moves.length]).toEqual([true, 0]);
  await pass(700);
  await act(async () => {
    confirmKey().click();
    confirmKey()?.click();
  });
  await pass(50);
  expect(moves.map((one) => [one.symbol, one.venueClientOrderId, one.triggerPrice])).toEqual([['BBB-PERP', '0xb', '1098']]);
  expect(sent).toBe(1);
  expect(price()).toBeNull();
  expect(note()).toContain('1,098');
});

// Catches: Enter alone letting a stop go farther from the price, where the position can lose more.
it('a stop that can lose more opens its review only with Shift and Enter, and the review says so', async () => {
  await draw();
  await pickUp('AAA-PERP');
  await press('ArrowDown');
  await press('Enter');
  expect(sheet()).toBeNull();
  await press('Enter', { shift: true });
  expect(sheet()?.querySelector('[data-testid="exit-line-review-warning"]')).not.toBeNull();
  expect(moves).toEqual([]);
});

// Catches: a stop for a part moved from its row as if it covered the whole position, which the same move on the chart does say.
it('the review of a stop that covers a part says that the rest has none', async () => {
  const covered = () => sheet()?.querySelector('[data-testid="stops-cover-after"]')?.textContent;
  orders = orders.map((one) => (one.symbol === 'AAA-PERP' ? { ...one, amount: '0.5', remaining: '0.5' } : one));
  await draw();
  for (const [symbol, nearer, words] of [
    ['AAA-PERP', 'ArrowUp', 'The stops cover 0.5 of 2. The rest has no stop.'],
    ['BBB-PERP', 'ArrowDown', undefined],
  ] as const) {
    await pickUp(symbol);
    await press(nearer);
    await press('Enter');
    expect([sheet()?.textContent?.includes(symbol.slice(0, 3)), covered()]).toEqual([true, words]);
    await act(async () => [...sheet()!.querySelectorAll('button')].find((b) => b.textContent === 'Cancel')!.click());
    await pass(10);
    await press('Escape', { on: row(symbol) });
  }
});

// Catches: a change kept, and sent to whatever rests there now, after its stop or its position went away.
it('the change is dropped and says why when the stop goes or the position changes sides', async () => {
  await draw();
  await pickUp('AAA-PERP');
  await press('ArrowUp');
  orders = orders.filter((one) => one.symbol !== 'AAA-PERP');
  await draw();
  expect([price(), note()]).toEqual([null, expect.stringContaining('no longer rests')]);
  await pickUp('BBB-PERP');
  positions = positions.map((one) => (one.symbol === 'BBB-PERP' ? { ...one, side: 'long' } : one));
  await draw();
  expect([price(), note()]).toEqual([null, expect.stringContaining('changed sides')]);
  expect(moves).toEqual([]);
});

// Catches: a stop called moved when the venue refused it or never answered.
it.each([
  ['refused', 'refused the move'],
  ['lost', 'has not said'],
] as const)('an answer that is %s leaves the old stop on show and says so', async (answer, words) => {
  answers = [answer];
  await draw();
  await pickUp('AAA-PERP');
  await press('ArrowUp');
  await press('Enter');
  await pass(700);
  await act(async () => confirmKey().click());
  await pass(50);
  expect(note()).toContain(words);
  expect(row('AAA-PERP').querySelector('[data-cell="stop"]')?.textContent).toContain('900.0');
});

// Catches: two stops left on one position without a word, or with words that doubt the new one: the old one would close more later, at a price
// nobody chose any more. Every answer here is a valid one, so only the orders that rest at the end show it.
it.each([
  ['the cancel had no answer once', ['accepted', 'lost'], 'The venue holds your stop at 900.2.', ['0xnew']],
  ['the cancel never had an answer', ['accepted', 'lost', 'lost', 'lost'], 'not said whether the old one at 900 was', ['0xa', '0xnew']],
  ['the cancel is refused each time', ['accepted', 'refused', 'refused', 'refused'], 'Both rest now', ['0xa', '0xnew']],
  ['the new one had no answer, and rests', ['lost but there'], 'The venue holds your stop at 900.2.', ['0xnew']],
] as const)('where a stop is placed anew before the old one goes, %s', async (_name, given, words, rest) => {
  placesAnew = true;
  answers = [...given];
  await draw();
  await pickUp('AAA-PERP');
  await press('ArrowUp');
  await press('Enter');
  await pass(700);
  await act(async () => confirmKey().click());
  const said: (string | null)[] = [];
  for (let at = 0; at < 40; at += 1) {
    await pass(500);
    if (at % 10 === 0) await draw();
    said.push(note());
  }
  expect(said.join()).toContain(words);
  expect(said.at(-1)).toBe(rest.length === 1 ? null : said.findLast((one) => one !== null));
  expect(orders.filter((o) => o.symbol === 'AAA-PERP').map((o) => o.venueClientOrderId)).toEqual(rest);
});

// Catches: a position without a stop getting one for part of its size, or on the side that closes it at once.
it('a position without a stop starts one for its whole size, on the losing side', async () => {
  await draw();
  await pickUp('CCC-PERP');
  expect(price()?.dataset.to).toBe('990');
  await press('Enter');
  await pass(700);
  await act(async () => confirmKey().click());
  await pass(50);
  expect(stops.map((one) => [one.symbol, one.side, one.quantity, one.triggerPrice])).toEqual([['CCC-PERP', 'sell', '2', '990']]);
});

// Catches: a letter typed in a field, or in a row's own field, picking up a stop.
it('the keys do nothing from a field, and Esc sends nothing and puts the stop back', async () => {
  await draw();
  const field = row('AAA-PERP').querySelector('input')!;
  field.focus();
  await press('s');
  expect(price()).toBeNull();
  await pickUp('AAA-PERP');
  await press('ArrowUp');
  await press('Escape');
  expect([price(), moves.length, stops.length]).toEqual([null, 0, 0]);
});

const field = () => host.querySelector<HTMLInputElement>('.pd-size-edit input');
const keepHead = () => host.querySelector('[data-testid="keep-size-head"]')?.textContent ?? null;
const keepNote = () => host.querySelector('[data-testid="keep-size-note"]')?.textContent ?? null;
const sizes = () => document.querySelector<HTMLElement>('[data-testid="keep-sizes-review"]');
const closes = () => [...sizes()!.querySelectorAll('[data-line="closes"]')].map((one) => one.textContent);
const placed = () => runs.flatMap((one) => (one.kind === 'place_order' ? [[one.symbol, one.side, one.amount, one.reduceOnly]] : []));
async function typeSize(symbol: string, text: string) {
  row(symbol).focus();
  vi.spyOn(row(symbol), 'matches').mockImplementation(
    (selector) => selector.includes(':focus-visible') || HTMLElement.prototype.matches.call(row(symbol), selector),
  );
  await press(text[0]!);
  await fill(text);
}
async function fill(text: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    set.call(field()!, text);
    field()!.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function confirmSizes() {
  await pass(800);
  const key = [...sizes()!.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Confirm'))!;
  await act(async () => {
    key.click();
    key.click();
  });
  await pass(50);
}

// Catches: a typed size closing the wrong side, the wrong coin or the amount kept instead of the amount over, or a second press sending
// it twice. Each of those is a valid reduce-only order, so nothing else would refuse it.
it('Tab types a size for the next position, and one review closes only what is over in each, once', async () => {
  await draw();
  await typeSize('AAA-PERP', '0.5');
  await press('Tab');
  expect(field()?.closest('tr')?.dataset.symbol).toBe('BBB-PERP');
  await fill('50%');
  await pass(50);
  expect(keepHead()).toContain('2.0x → 1.2x');
  await press('Enter');
  await pass(50);
  expect(closes()).toEqual(['−1.5 AAA', '−1 BBB']);
  expect(runs).toEqual([]);
  await confirmSizes();
  expect(placed()).toEqual([
    ['AAA-PERP', 'sell', '1.5', true],
    ['BBB-PERP', 'buy', '1', true],
  ]);
  expect(orders).toHaveLength(2);
});

// Catches: a result counted at the mark, a better price than the book gives this close, so the review promises more than the fill makes.
// 1 at 999 and 0.5 at 998: 1.5 sold for 1,498 that cost 1,500, and 0.15 for our fee.
const SHOWN = [
  { price: '999', amount: '1' },
  { price: '998', amount: '4' },
];
it.each([
  ['what the book gives for that size', SHOWN, /^Result at about 998\.7, after fees: −2\.15 USDC$/],
  ['the worst price while the book is not read', null, /^Result at the worst price, after fees: −/],
])('the review of a typed size counts the result at %s', async (_name, bids, said) => {
  book = bids && { symbol: 'AAA-PERP', bids, asks: [] };
  markets = markets.map((one) => ({ ...one, takerFeeBps: { known: true, value: '0' } }));
  fills = [{ symbol: 'AAA-PERP', side: 'buy', amount: '2', price: '1000', venueFee: '0', builderFee: '0', filledAt: AT } as VenueFill];
  await draw();
  await typeSize('AAA-PERP', '0.5');
  await press('Enter');
  await pass(50);
  expect(sizes()!.querySelector('[data-line="result"]')!.textContent).toMatch(said);
});

// Catches: a size above what is held going out as an order, or a typo taken for zero, which would close the whole position.
// Catches: the stop cancelled before the position is closed, or although it isn't: what is left would stand without one.
it.each([
  ['filled', true],
  ['unfilled', false],
  ['lost', false],
] as const)('a size of 0 closes the position whole; its stop goes only after that close filled (%s)', async (answer, stopGoes) => {
  filled = answer;
  await draw();
  await typeSize('AAA-PERP', '0');
  await press('Enter');
  await pass(50);
  await confirmSizes();
  expect(placed()).toEqual([['AAA-PERP', 'sell', '2', true]]);
  expect(runs.map((one) => one.kind)).toEqual(stopGoes ? ['place_order', 'cancel_orders'] : ['place_order']);
  expect(orders.some((o) => o.symbol === 'AAA-PERP')).toBe(!stopGoes);
  expect(keepNote()?.includes('stop was left in place')).toBe(answer === 'lost');
});

// Catches: the stop of an entry order that still waits going along with the close, so the position that order opens would have none.
it('a whole close leaves the stops that wait for another entry order', async () => {
  const waits = (id: string, side: 'buy' | 'sell'): VenueOrder => ({ ...orders[0]!, venueClientOrderId: id, side, waitsForEntry: true });
  orders.push(waits('0xheld-long', 'sell'), waits('0xheld-short', 'buy'));
  await draw();
  await typeSize('AAA-PERP', '0');
  await press('Enter');
  await pass(50);
  await confirmSizes();
  expect(runs.map((one) => one.kind)).toEqual(['place_order', 'cancel_orders']);
  expect(orders.map((one) => one.venueClientOrderId)).toEqual(['0xb', '0xheld-long', '0xheld-short']);
});

// Catches: a coin called closed while an order that can open it again still waits, without the stop that went with the position; every
// such order is a valid one, so nothing else would name it.
it.each([
  ['taken', true],
  ['refused', false],
  ['too late', false],
] as const)('a size of 0 names and cancels the orders that could open the coin again, before the close (cancel %s)', async (how, good) => {
  cancels = how;
  const rested = { ...orders[0]!, status: 'open', type: 'limit', price: '980', amount: '1', remaining: '1', trigger: null } as const;
  const waits = (id: string, side: 'buy' | 'sell', more: Partial<VenueOrder> = {}): VenueOrder => ({
    ...rested,
    venueClientOrderId: id,
    side,
    reduceOnly: false,
    ...more,
  });
  orders.push(waits('0xdip', 'buy'), waits('0xother', 'buy', { symbol: 'BBB-PERP' }), waits('0xexit', 'sell', { reduceOnly: true }));
  await draw();
  await typeSize('AAA-PERP', '0');
  await press('Enter');
  await pass(50);
  const named = [...sizes()!.querySelectorAll<HTMLElement>('[data-review-cancel]')].map((one) => one.dataset.reviewCancel);
  expect(named).toEqual(['0xdip', '0xa']);
  await confirmSizes();
  const did = runs.map((one) => (one.kind === 'cancel_orders' ? one.orders[0]!.venueClientOrderId : one.kind));
  // A stop stays while an order that may have filled can still leave a part open.
  expect(did).toEqual(how === 'too late' ? ['0xdip', 'place_order'] : ['0xdip', 'place_order', '0xa']);
  expect(orders.map((one) => one.venueClientOrderId)).toEqual(expect.arrayContaining(['0xb', '0xother', '0xexit']));
  expect(host.querySelector('[data-testid="keep-size-note"]')?.className.includes('lt-note-good')).toBe(good);
  expect(keepNote()?.includes('1 AAA at 980')).toBe(!good);
});

// Catches: a close on its way described by a position that is already gone: "all 0", and a margin account it never had.
