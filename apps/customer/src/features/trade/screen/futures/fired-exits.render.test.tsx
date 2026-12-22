// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ToastProvider } from '@intafaced/ui/lit';
import type { VenueFill } from '../../venue-api';
import { FiredExits } from './FiredExits';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const world = vi.hoisted(() => ({ fills: null as { asOf: string; value: unknown[] } | null, history: [] as unknown[], asked: 0 }));
vi.mock('../../venue/VenueKit', async (original) => ({
  ...(await original<typeof import('../../venue/VenueKit')>()),
  useVenueAccount: () => ({ fills: { data: world.fills, failure: null, reload: () => undefined } }),
  useVenueApi: () => ({
    orderHistory: () => {
      world.asked += 1;
      return Promise.resolve({ ok: true, data: { asOf: AT, orders: world.history, next: null } });
    },
  }),
}));

const OWNER = '0x00000000000000000000000000000000000000f1';
const AT = '2026-12-22T02:57:00.000Z';
const fill = (over: Partial<VenueFill>): VenueFill => ({
  fillId: 'f-open',
  venueClientOrderId: '0x01',
  symbol: 'BTC-PERP',
  side: 'buy',
  price: '45317',
  amount: '0.003',
  role: 'taker',
  venueFee: '0.02',
  builderFee: '0.01',
  feeAsset: 'USDC',
  realisedPnl: null,
  filledAt: '2026-12-22T02:40:00.000Z',
  positionBefore: '0',
  ...over,
});
const sold = (id: string, over: Partial<VenueFill>) =>
  fill({ fillId: `f-${id}`, venueClientOrderId: id, side: 'sell', realisedPnl: '-0.41', filledAt: '2026-12-22T02:56:58.000Z', ...over });
const order = (id: string, role: 'stop_loss' | 'take_profit' | null, over = {}, state = 'triggered') => ({
  placedAt: '2026-12-22T02:41:00.000Z',
  order: {
    venueClientOrderId: id,
    symbol: 'BTC-PERP',
    side: 'sell',
    trigger: role && { price: '45115', source: 'mark', role, state, triggeredAt: '2026-12-22T02:56:58.000Z', failure: null },
    ...over,
  },
});

let host: HTMLDivElement;
let root: Root;
const open = () => {
  root = createRoot(host);
};
const answer = (fills: VenueFill[], history: unknown[] = []) => {
  world.fills = { asOf: AT, value: fills };
  world.history = history;
  return act(async () =>
    root.render(
      <ToastProvider closeLabel="Dismiss">
        <FiredExits owner={OWNER} />
      </ToastProvider>,
    ),
  );
};
const said = () => document.body.textContent ?? '';
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse(AT) });
  localStorage.clear();
  world.asked = 0;
  host = document.createElement('div');
  document.body.append(host);
  open();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const OPENED = fill({});
const STOPPED = sold('0x02', { price: '45109', amount: '0.001', positionBefore: '0.003' });

// Catches: a stop that fired with nothing on the desk saying so, or one told as closing a position it only made smaller.
it('says at once that a stop filled: size, price, trigger, result and what is still open', async () => {
  await answer([OPENED]);
  await answer([STOPPED, OPENED], [order('0x02', 'stop_loss')]);
  expect(said()).toContain('Stop loss filled, BTC-PERP');
  expect(said()).toContain('sold 0.001 at 45,109. Set to fire at 45,115. Result −0.41 USDC, fees 0.03 USDC. 0.002 is still open.');
});

// Catches: a stop that fired while the page was closed never told, or told again at every visit.
it('tells it once on return when the page was closed, and the first visit tells nothing old', async () => {
  await answer([STOPPED, OPENED], [order('0x02', 'stop_loss')]);
  expect(said()).not.toContain('Stop loss');
  act(() => root.unmount());
  open();
  const target = sold('0x03', { amount: '0.002', positionBefore: '0.002', realisedPnl: '3', filledAt: '2026-12-22T02:56:59.000Z' });
  const history = [order('0x03', 'take_profit'), order('0x02', 'stop_loss')];
  await answer([target, STOPPED, OPENED], history);
  expect(said()).toContain('Take profit filled, BTC-PERP');
  expect(said()).toContain('Result +3 USDC, fees 0.03 USDC. The position is closed.');
  expect(said()).not.toContain('Stop loss');
  act(() => root.unmount());
  open();
  await answer([target, STOPPED, OPENED], history);
  expect(said()).not.toContain('Take profit');
});

// Catches: the person's own close told as a stop, or a stop lost because the venue lists its order, or that it fired, a moment after its fill.
it('stays quiet about the person’s own close, and waits for an order the venue has not listed yet', async () => {
  await answer([OPENED]);
  await answer([STOPPED, OPENED], [order('0x02', null)]);
  expect(world.asked).toBe(1);
  expect(said()).not.toContain('filled');
  const later = sold('0x04', { amount: '0.002', positionBefore: '0.002', filledAt: '2026-12-22T02:56:59.500Z' });
  await answer([later, STOPPED, OPENED], [order('0x02', null)]);
  expect(said()).not.toContain('filled');
  await answer([later, STOPPED, OPENED], [order('0x04', 'stop_loss', {}, 'waiting'), order('0x02', null)]);
  expect(said()).not.toContain('filled');
  await answer([later, STOPPED, OPENED], [order('0x04', 'stop_loss'), order('0x02', null)]);
  expect(said()).toContain('Stop loss filled, BTC-PERP');
});

// Catches: the person's own breakout entry told as a stop because it sold into a long they held; the venue gives both the same trigger role, so only the order's own origin and reduce-only mark tell them apart.
it('never calls a breakout entry a stop when it made a position smaller', async () => {
  await answer([OPENED]);
  await answer([STOPPED, OPENED], [order('0x02', 'stop_loss', { origin: 'user', reduceOnly: false })]);
  expect(world.asked).toBe(1);
  expect(said()).not.toContain('filled');
});
