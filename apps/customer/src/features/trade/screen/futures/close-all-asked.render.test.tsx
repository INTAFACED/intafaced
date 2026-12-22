// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenueOrder, VenuePosition, VenueUp } from '../../venue-api';
import type { ActionResult, RunAction } from '../../venue/VenueKit';
import { TestVenueProvider } from '../../venue/venue.testkit';
import type { CloseAllAsk } from './close-all-scope';
import { CloseAllAsked } from './CloseAllAsked';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ASOF = '2026-12-01T00:00:00Z';
const ok = <T,>(value: T) => Promise.resolve({ ok: true, data: { asOf: ASOF, value } });
const market = (symbol: string) =>
  ({
    symbol,
    baseAsset: symbol.split('-')[0],
    quoteAsset: 'USDC',
    orderTypes: ['market', 'limit'],
    tickSize: '0.1',
    lotSize: '0.001',
  }) as VenueMarket;
const position = (symbol: string, side: 'long' | 'short', unrealisedPnl: string) =>
  ({ symbol, side, size: '2', entryPrice: '100', markPrice: '101', unrealisedPnl }) as VenuePosition;
const order = (symbol: string, id: string) =>
  ({ symbol, venueClientOrderId: id, side: 'buy', price: '50', amount: '1', remaining: '1', status: 'open' }) as VenueOrder;
const done: ActionResult = {
  kind: 'outcome',
  reused: false,
  clientOrderId: '0xc',
  nonce: '1',
  outcome: { definite: true, accepted: true, order: { status: 'filled' }, legs: [{ definite: true, accepted: true }] } as Extract<
    ActionResult,
    { kind: 'outcome' }
  >['outcome'],
};
const HELD = [position('BTC-PERP', 'long', '10'), position('OIL-PERP', 'long', '-5'), position('ETH-PERP', 'short', '-3')];
const ORDERS = [order('BTC-PERP', '0xb1'), order('OIL-PERP', '0xd1'), order('SOL-PERP', '0xe1')];
const api = {
  positions: () => ok(HELD),
  openOrders: () => ok(ORDERS),
  orderByClientId: () => ok(null),
  protections: () => Promise.resolve({ ok: true, data: { protections: [] } }),
  preview: () => Promise.resolve({ ok: false, reason: 'unreachable', message: 'TEST quiet' }),
};
const status = { venue: { id: 'v', displayName: 'TEST venue' }, closeSlippageBps: 1_000, cancelsPerAction: 20 } as VenueUp;

const run = vi.fn<RunAction>(async () => done);
let host: HTMLDivElement;
let root: Root;
let trader = 0;

const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
async function type(ask: CloseAllAsk) {
  const owner = `0x${String((trader += 1)).padStart(40, '2')}`;
  act(() =>
    root.render(
      <TestVenueProvider owner={owner} api={api} actions={{ run }}>
        <CloseAllAsked
          ask={ask}
          perps={['BTC-PERP', 'OIL-PERP', 'ETH-PERP', 'SOL-PERP'].map(market)}
          status={status}
          owner={owner}
          onClose={() => undefined}
        />
      </TestVenueProvider>,
    ),
  );
  await pass(10);
}
async function confirm() {
  await pass(700);
  const key = [...document.querySelectorAll('button')].find((one) => one.textContent === 'Confirm close');
  await act(async () => {
    key!.click();
    await vi.advanceTimersByTimeAsync(10);
  });
}
const text = (id: string) => document.querySelector(`[data-testid="${id}"]`)?.textContent ?? null;
const sent = () =>
  run.mock.calls.map(([intent]) =>
    intent.kind === 'cancel_orders'
      ? `cancel ${intent.orders[0]!.symbol}`
      : intent.kind === 'place_order'
        ? `${intent.side} ${intent.symbol}`
        : intent.kind,
  );

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(ASOF) });
  run.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe('close everything but the markets a trader names', () => {
  // Catches: a kept market closed, or its waiting orders cancelled, because the scope is lost between the words, the review and the send.
  it('names the kept market first, leaves its position and its orders alone, and does the rest', async () => {
    await type({ keep: ['oil'] });
    expect(text('close-all-kept')).toBe('OIL-PERP stays open. Its waiting orders stay too.');
    expect(run).not.toHaveBeenCalled();
    await confirm();
    expect(sent().sort()).toEqual(['buy ETH-PERP', 'cancel BTC-PERP', 'cancel SOL-PERP', 'sell BTC-PERP']);
  });

  // Catches: "only winners" that closes a loser or touches another market's waiting orders.
  it('only winners closes the winner and leaves every other market’s orders', async () => {
    await type({ keep: [], only: 'winners' });
    await confirm();
    expect(sent().sort()).toEqual(['cancel BTC-PERP', 'sell BTC-PERP']);
  });

  // Catches: a name the desk can't place dropped in silence, so the market the trader meant to keep is closed with the rest.
  it.each([
    ['gold', '“gold” isn’t a market on this desk. Nothing was sent.'],
    ['sol', 'You hold no sol, so it can’t be kept. Nothing was sent.'],
    [' ', 'Name the market to keep. Nothing was sent.'],
  ])('keeping “%s” closes nothing and says which name', async (name, why) => {
    await type({ keep: ['oil', name] });
    expect(text('close-all-problem')).toBe(`${why} You hold BTC-PERP, OIL-PERP, ETH-PERP.`);
    await pass(1_000);
    expect([...document.querySelectorAll('button')].map((one) => one.textContent)).not.toContain('Confirm close');
    expect(run).not.toHaveBeenCalled();
  });
});
