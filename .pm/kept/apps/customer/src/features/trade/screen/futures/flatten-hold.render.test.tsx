// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenueOrder, VenuePosition } from '../../venue-api';
import type { ActionResult, RunAction } from '../../venue/VenueKit';
import { FlattenHold } from './VenueFlatten';
import { closeWorstPrice } from './close-prices';
import { TestVenueProvider } from '../../venue/venue.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const venueReads = {
  positions: [] as unknown[],
  orders: [] as unknown[],
  byClientId: null as unknown,
  protections: [] as unknown[],
  asOf: '2026-11-28T05:00:00.000Z',
};
const venueApiProps = {
  positions: () => Promise.resolve({ ok: true, data: { asOf: venueReads.asOf, value: venueReads.positions } }),
  openOrders: () => Promise.resolve({ ok: true, data: { asOf: venueReads.asOf, value: venueReads.orders } }),
  orderByClientId: () => Promise.resolve({ ok: true, data: { asOf: venueReads.asOf, value: venueReads.byClientId } }),
  protections: () => Promise.resolve({ ok: true, data: { protections: venueReads.protections } }),
  preview: () =>
    Promise.resolve({
      ok: true,
      data: {
        venueId: 'v',
        asOf: venueReads.asOf,
        value: {
          venueFee: { known: true, value: { amount: '1.35', asset: 'USDC' } },
          builderFee: { known: true, value: { amount: '0.3', asset: 'USDC' } },
        },
      },
    }),
};

const market = (symbol: string) =>
  ({
    symbol,
    baseAsset: symbol.split('-')[0],
    quoteAsset: 'USDC',
    orderTypes: ['market', 'limit'],
    tickSize: '0.1',
    lotSize: '0.001',
  }) as VenueMarket;
const position = (symbol: string, side: 'long' | 'short', size: string) =>
  ({ symbol, side, size, entryPrice: '59000', markPrice: '60000', unrealisedPnl: '10' }) as VenuePosition;
const order = (symbol: string, id: string) =>
  ({ symbol, venueClientOrderId: id, side: 'buy', price: '50000', amount: '0.1', remaining: '0.1', status: 'open' }) as VenueOrder;
let turn = 0;
let owner = '';
const filled: ActionResult = {
  kind: 'outcome',
  reused: false,
  clientOrderId: '0xc',
  nonce: '1',
  outcome: { definite: true, accepted: true, venueRef: null, order: { status: 'filled' }, asOf: new Date() } as never,
};
const cancelled: ActionResult = {
  ...filled,
  outcome: {
    definite: true,
    accepted: true,
    venueRef: null,
    order: null,
    legs: [{ definite: true, accepted: true }],
    asOf: new Date(),
  } as never,
};
const refused = (detail: string): ActionResult => ({
  kind: 'outcome',
  reused: false,
  clientOrderId: '0xc',
  nonce: '1',
  outcome: { definite: true, accepted: false, refusal: { venueId: 'v', code: 'venue_rejected', detail }, asOf: new Date() } as never,
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  turn += 1;
  owner = `0x${String(turn).padStart(40, '1')}`;
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  venueReads.positions = [];
  venueReads.orders = [];
  venueReads.byClientId = null;
  venueReads.protections = [];
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const keyNamed = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === name);
const button = () => (keyNamed('Flatten everything') ?? keyNamed('Flattening…'))!;
const press = (type: string) => act(() => void button().dispatchEvent(new PointerEvent(type, { bubbles: true })));
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const hold = async () => {
  press('pointerdown');
  await pass(650);
  press('pointerup');
  await pass(10);
};
const review = () => document.querySelector<HTMLElement>('[data-testid="venue-flatten-review"]');
const confirm = async () => {
  await pass(700);
  await act(async () => {
    keyNamed('Confirm flatten')!.click();
    await vi.advanceTimersByTimeAsync(10);
  });
};
const flatten = async () => {
  await hold();
  await confirm();
};
const retry = async (symbol: string) => {
  await act(async () => {
    keyNamed(`Retry ${symbol}`)!.click();
    await vi.advanceTimersByTimeAsync(10);
  });
};
const verdict = () => host.querySelector('[data-testid="venue-flatten-verdict"]');
const lines = () => [...host.querySelectorAll('[data-testid="venue-flatten-legs"] li')];

function render(
  run: RunAction,
  positions: VenuePosition[],
  orders: VenueOrder[] = [],
  onSettled = vi.fn(),
  cancelsPerAction: number | null = 20,
  heldKey: (venueClientOrderId: string) => string | undefined = () => undefined,
) {
  venueReads.positions = positions;
  venueReads.orders = orders;
  act(() =>
    root.render(
      <TestVenueProvider api={venueApiProps}>
        <FlattenHold
          positions={positions}
          orders={orders}
          markets={[market('BTC-PERP'), market('ETH-PERP'), market('SOL-PERP')]}
          owner={owner}
          run={run}
          closeSlippageBps={1000}
          closeWorst={closeWorstPrice}
          cancelsPerAction={cancelsPerAction}
          heldKey={heldKey}
          venueName="TEST venue"
          onSettled={onSettled}
        />
      </TestVenueProvider>,
    ),
  );
}

describe('Flatten everything, when the venue refuses, stays silent or the key is pressed twice', () => {
  // Catches: Flatten cancelling a position's stop before its close, so a close the venue refuses leaves the position open with no stop; the other tests here only check that every leg is sent.
  it("#4 #5 a refused close keeps that market's stop on the venue; once Retry closes it, the stop is cancelled (#12586)", async () => {
    const stop = { ...order('BTC-PERP', '0xs1'), side: 'sell', reduceOnly: true } as VenueOrder;
    const far = "The prices in the BTC-PERP order book are too far from the venue's reference price for a market order.";
    const run = vi.fn<RunAction>(async (intent, opts) => {
      if (intent.kind === 'cancel_orders') {
        const gone = new Set(intent.orders.map((o) => o.venueClientOrderId));
        venueReads.orders = (venueReads.orders as VenueOrder[]).filter((o) => !gone.has(o.venueClientOrderId!));
        return cancelled;
      }
      if (!opts?.retryRefused) return refused(far);
      venueReads.positions = [];
      return filled;
    });
    render(run, [position('BTC-PERP', 'long', '0.001')], [stop, order('PURR-USDC', '0xb1')]);
    await flatten();
    expect(run.mock.calls.map((c) => c[0])).toMatchObject([
      { kind: 'cancel_orders', orders: [{ venueClientOrderId: '0xb1' }] },
      { kind: 'place_order', symbol: 'BTC-PERP', side: 'sell', reduceOnly: true },
    ]);
    expect(lines().map((l) => `${l.getAttribute('data-leg')} ${l.getAttribute('data-symbol')} ${l.getAttribute('data-state')}`)).toEqual([
      'cancel PURR-USDC done',
      'close BTC-PERP failed',
      'cancel BTC-PERP kept',
    ]);
    expect(lines()[2]?.textContent).toContain('kept: it still guards the position flatten could not close');
    expect(verdict()?.getAttribute('data-verdict')).toBe('not_clear');
    expect(verdict()?.textContent).toContain(`BTC-PERP (${far})`);
    expect([...host.querySelectorAll('button')].filter((b) => b.textContent?.startsWith('Retry'))).toHaveLength(1);
    await retry('BTC-PERP');
    await confirm();
    expect(run.mock.calls.slice(2).map((c) => c[0])).toMatchObject([
      { kind: 'place_order', symbol: 'BTC-PERP', reduceOnly: true },
      { kind: 'cancel_orders', orders: [{ symbol: 'BTC-PERP', venueClientOrderId: '0xs1' }] },
    ]);
    expect(lines().map((l) => l.getAttribute('data-state'))).toEqual(['done', 'done', 'done']);
    expect(verdict()?.getAttribute('data-verdict')).toBe('clear');
  });

  // Catches: a second close signed by a double press, or by the press that opened the review still being down.
  it('a double press sends each leg once, and a press in the moment the review appears, or a key held down, sends nothing', async () => {
    const run = vi.fn<RunAction>(() => new Promise<ActionResult>(() => undefined));
    render(run, [position('BTC-PERP', 'long', '0.5')]);
    await hold();
    expect(keyNamed('Confirm flatten')!.disabled).toBe(true);
    await pass(700);
    const confirmKey = keyNamed('Confirm flatten')!;
    expect(confirmKey.disabled).toBe(false);
    for (const pressed of [confirmKey, keyNamed('Cancel')!]) {
      const held = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
      act(() => void pressed.dispatchEvent(held));
      expect(held.defaultPrevented).toBe(true);
    }
    expect(run).not.toHaveBeenCalled();
    await act(async () => {
      confirmKey.click();
      confirmKey.click();
      await vi.advanceTimersByTimeAsync(10);
      confirmKey.click();
    });
    await pass(1_000);
    expect(run).toHaveBeenCalledTimes(1);
  });

  // Catches: an unanswered close asked again at a new price: the server refuses that as another action, the leg reads failed, and Retry signs a second close.
  it('a close with no answer is held as unknown: after the mark moves, the next flatten only checks that same close', async () => {
    const run = vi.fn<RunAction>().mockResolvedValue({ kind: 'unknown', clientOrderId: '0xc', nonce: null });
    render(run, [position('BTC-PERP', 'long', '0.5')]);
    await flatten();
    expect(lines()[0]?.getAttribute('data-state')).toBe('unknown');
    expect(verdict()?.getAttribute('data-verdict')).toBe('not_clear');
    expect(keyNamed('Retry BTC-PERP')).toBeUndefined();
    venueReads.positions = [{ ...position('BTC-PERP', 'long', '0.5'), markPrice: '58000' }];
    await hold();
    expect(review()?.querySelector('[data-review-close="BTC-PERP"]')?.getAttribute('data-checking')).toBe('true');
    expect(review()?.textContent).toContain('already sent');
    await confirm();
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[1]![0]).toEqual(run.mock.calls[0]![0]);
  });
});
