// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import type { VenueMarket, VenuePosition } from '../../venue-api';
import type { RunAction } from '../../venue/VenueKit';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { CloseControl } from './VenueBlotter';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ASOF = '2026-12-23T00:00:00.000Z';
let owners = 0;
let OWNER = '';
let market: VenueMarket;
let long: VenuePosition;
const now = { positions: [] as VenuePosition[], bid: '59990', ask: '60000' };
const run = vi.fn<RunAction>();
const preview = vi.fn();
const bestPrices = vi.fn();
const listed = <T,>(value: T) => ({ ok: true, data: { asOf: ASOF, value } });
const api = {
  preview,
  bestPrices,
  positions: async () => listed(now.positions),
  orderByClientId: async () => listed(null),
};

let host: HTMLDivElement;
let root: Root;
beforeAll(async () => {
  const recorded = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });
  const position = recorded.positions.find((one) => one.side === 'long');
  const listing = recorded.markets.find((one) => one.kind === 'perpetual');
  if (!position || !listing) throw new Error('the recording holds no long or no perpetual after its fifth action');
  market = { ...listing, symbol: 'BTC-PERP', baseAsset: 'BTC', orderTypes: ['market', 'limit'], tickSize: '1', lotSize: '0.001' };
  long = { ...position, symbol: 'BTC-PERP', size: '0.25', entryPrice: '55000', markPrice: '60000' };
});
beforeEach(() => {
  vi.useFakeTimers({ now: new Date(ASOF) });
  OWNER = `0x${String((owners += 1)).padStart(40, '0')}`;
  Object.assign(now, { positions: [long], bid: '59990', ask: '60000' });
  run.mockReset().mockResolvedValue({
    kind: 'outcome',
    reused: false,
    clientOrderId: '0xc',
    nonce: '1',
    outcome: { definite: true, accepted: true, venueRef: null, order: null, asOf: ASOF },
  });
  bestPrices.mockReset().mockImplementation(async () => ({
    ok: true,
    data: { asOf: ASOF, value: { symbol: 'BTC-PERP', bid: now.bid, ask: now.ask }, slippageCapBps: { known: true, value: '50' } },
  }));
  preview.mockReset().mockResolvedValue(
    listed({
      venueFee: { known: true, value: { amount: '1.35', asset: 'USDC' } },
      builderFee: { known: true, value: { amount: '0.3', asset: 'USDC' } },
    }),
  );
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  row();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const row = () =>
  act(() =>
    root.render(
      <TestVenueProvider owner={OWNER} api={api}>
        <CloseControl
          position={long}
          old={false}
          figuresAsOf={ASOF}
          market={market}
          owner={OWNER}
          run={run}
          closeSlippageBps={50}
          onDone={() => undefined}
        />
      </TestVenueProvider>,
    ),
  );
const button = () => [...host.querySelectorAll('button')].find((one) => one.textContent?.startsWith('Close '))!;
const seen = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const pointer = (type: string, over: PointerEventInit = {}) =>
  act(
    async () => void button().dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, isPrimary: true, pointerId: 1, ...over })),
  );
const click = (detail = 1) => act(async () => void button().dispatchEvent(new MouseEvent('click', { bubbles: true, detail })));
const release = async () => {
  await pointer('pointerup');
  await click();
};
async function percent(value: string) {
  const field = host.querySelector('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const LONG_ENOUGH = 2_000;

describe('holding Close on a position’s row sends it (#16794)', () => {
  // Catches: a hold that sends another amount than the row says, sends twice, or opens a review on top of what it sent.
  it.each([
    ['100', '0.25'],
    ['50', '0.125'],
  ])('a hold on Close %s%% sends one order that can only reduce, for %s', async (part, amount) => {
    if (part !== '100') await percent(part);
    await pointer('pointerdown');
    await pass(400);
    expect(seen('venue-close-holding')?.dataset.worst).toBe('59691');
    expect(seen('venue-close-holding')?.textContent).toContain('59,691');
    expect(run).not.toHaveBeenCalled();
    await pass(LONG_ENOUGH);
    await release();
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0]).toMatchObject({
      kind: 'place_order',
      symbol: 'BTC-PERP',
      side: 'sell',
      amount,
      price: '59691',
      timeInForce: 'IOC',
      reduceOnly: true,
    });
    expect(seen('venue-close-review')).toBeNull();
    expect(seen('venue-close-outcome')).not.toBeNull();
    await pass(LONG_ENOUGH);
    expect(run).toHaveBeenCalledTimes(1);
  });

  // Catches: a hold that sends any other part without the review that part keeps.
  it.each(['1', '40', '49', '51', '93'])('a hold on Close at %s percent opens the review and sends nothing', async (part) => {
    await percent(part);
    await pointer('pointerdown');
    await pass(LONG_ENOUGH);
    await release();
    await pass(LONG_ENOUGH);
    expect(seen('venue-close-review')).not.toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  // Catches: a tap that sends, or that no longer opens the review.
  it('a tap opens the review and sends nothing', async () => {
    await pointer('pointerdown');
    await pass(100);
    await release();
    await pass(LONG_ENOUGH);
    expect(seen('venue-close-review')).not.toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  // Catches: a hold that goes on by itself after the finger left, or that turns into a review when it is let go.
  it.each([
    ['let go', async () => release()],
    ['slid off', async () => pointer('pointermove', { clientX: 500, clientY: 500 })],
    ['taken over by scrolling', async () => pointer('pointercancel')],
    ['interrupted by another window', async () => act(async () => void window.dispatchEvent(new Event('blur')))],
  ])('a hold that is %s sends nothing and opens nothing', async (_name, end) => {
    await pointer('pointerdown');
    await pass(600);
    expect(seen('venue-close-holding')).not.toBeNull();
    await end();
    await pass(LONG_ENOUGH);
    expect(run).not.toHaveBeenCalled();
    expect(seen('venue-close-review')).toBeNull();
    expect(seen('venue-close-let-go')?.textContent).toBe('You let go, so nothing was sent.');
  });

  // Catches: Enter or Space held down, or a quick double tap, taken for a hold.
  it('a key held down and a double tap open the review at most, and never send', async () => {
    for (const key of ['Enter', ' ']) {
      for (let repeat = 0; repeat < 30; repeat++)
        await act(async () => void button().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, repeat: repeat > 0 })));
      await click(0);
      await pass(LONG_ENOUGH);
    }
    expect(seen('venue-close-review')).not.toBeNull();
    expect(run).not.toHaveBeenCalled();
    act(() => root.unmount());
    root = createRoot(host);
    row();
    for (let tap = 0; tap < 2; tap++) {
      await pointer('pointerdown');
      await pass(60);
      await release();
      await pass(60);
    }
    await pass(LONG_ENOUGH);
    expect(run).not.toHaveBeenCalled();
  });

  it.each([{ button: 2 }, { isPrimary: false }])('a press that is not the main one (%o) holds nothing', async (over) => {
    await pointer('pointerdown', over);
    await pass(LONG_ENOUGH);
    expect(seen('venue-close-holding')).toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  // Catches: a slow answer that ends the hold with words about a Confirm nobody sees.
  it('a slow last look at the price keeps the hold going', async () => {
    await pointer('pointerdown');
    await pass(400);
    const answer = await bestPrices();
    let arrives = () => {};
    bestPrices.mockImplementation(() => new Promise((resolve) => (arrives = () => resolve(answer))));
    for (let step = 0; step < 50; step++) await pass(100);
    expect(run).not.toHaveBeenCalled();
    expect(seen('venue-close-refused')).toBeNull();
    expect(seen('venue-close-holding')).not.toBeNull();
    arrives();
    await pass(100);
    expect(run).toHaveBeenCalledTimes(1);
  });

  // Catches: an order sent at a price worse than the one that was on the screen while it was held.
  it('ends when the price moves past the worst price shown', async () => {
    await pointer('pointerdown');
    await pass(400);
    expect(seen('venue-close-holding')?.dataset.worst).toBe('59691');
    now.bid = '59690';
    await pass(LONG_ENOUGH);
    expect(run).not.toHaveBeenCalled();
    expect(seen('venue-close-refused')?.textContent).toBe('The price moved past 59,691 while you held, so nothing was sent.');
    await release();
    await pass(LONG_ENOUGH);
    expect(run).not.toHaveBeenCalled();
    expect(seen('venue-close-review')).toBeNull();
  });

  // Catches: a hold sent on a size that is no longer held; only a person can say whether the new one is meant.
  it('a position that changed meanwhile opens the review instead', async () => {
    await pointer('pointerdown');
    await pass(400);
    now.positions = [{ ...long, size: '0.1' }];
    await pass(LONG_ENOUGH);
    expect(run).not.toHaveBeenCalled();
    expect(seen('venue-close-review')?.querySelector('[data-line="close-size"]')?.getAttribute('data-value')).toBe('0.1');
    await release();
    await pass(LONG_ENOUGH);
    expect(run).not.toHaveBeenCalled();
  });

  // Catches: a hold that goes on when what it would cost, or where the price is now, could not be read.
  it('fees that could not be read send nothing', async () => {
    preview.mockResolvedValue({ ok: false, reason: 'unreachable', message: 'TEST no answer' });
    await pointer('pointerdown');
    await pass(LONG_ENOUGH);
    await release();
    expect(run).not.toHaveBeenCalled();
  });

  it('a price that could not be read again just before it is sent sends nothing', async () => {
    await pointer('pointerdown');
    await pass(400);
    expect(seen('venue-close-holding')).not.toBeNull();
    bestPrices.mockResolvedValue({ ok: false, reason: 'unreachable', message: 'TEST no answer' });
    await pass(LONG_ENOUGH);
    await release();
    expect(run).not.toHaveBeenCalled();
    expect(seen('venue-close-refused')?.textContent).toBe('The price could not be read while you held, so nothing was sent.');
  });
});
