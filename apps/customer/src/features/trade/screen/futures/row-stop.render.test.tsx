// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import { TestSessionProvider } from '../../../session';
import type { ProtectionRequest, TriggerMoveRequest, VenueMarket, VenueOrder, VenuePosition, VenueUp } from '../../venue-api';
import type { VenueAccount } from '../../venue/VenueKit';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { PanelRowsProvider } from '../perps/panel-market';
import { SummitMode } from '../summit/summit-context';
import { acceptedMoves } from './accepted-moves';
import { Blotter } from './VenueBlotter';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const AT = '2026-12-19T10:00:00.000Z';
type Answer = 'accepted' | 'refused' | 'lost';
let turn = 0;
let owner = '';
let markets: VenueMarket[];
let positions: VenuePosition[];
let orders: VenueOrder[];
let answers: Answer[];
let picks: string[];
const moves: TriggerMoveRequest[] = [];
const stops: ProtectionRequest[] = [];
let sent = 0;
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
  moveTrigger: (input: TriggerMoveRequest) => {
    moves.push(input);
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
    if (answer === 'lost') return Promise.resolve({ ok: false, reason: 'uncertain', message: 'TEST no answer' });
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
  [moves.length, stops.length, sent, answers, picks] = [0, 0, 0, [], []];
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
  vi.useRealTimers();
});

const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
async function draw() {
  const now = <T,>(value: T) => ({ data: { venueId: 'v', asOf: AT, value }, failure: null, reload: () => {} });
  const account: VenueAccount = {
    balances: now([]),
    openOrders: now(orders),
    fills: now([]),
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
                status={{ venue: { id: 'v', displayName: 'TEST venue' }, builder: { feeBps: '1' }, test: true } as VenueUp}
                market={markets[0]!}
                perps={markets}
                owner={owner}
                account={account}
                run={() => Promise.resolve({ kind: 'rejected' })}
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
