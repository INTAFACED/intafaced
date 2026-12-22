// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TestPolledProvider } from '../../protocol';
import { exitSignatures } from '../screen/futures/unanswered-exits';
import type { ProtectionView, VenueMarket, VenueOrder, VenuePosition } from '../venue-api';
import type { RunAction } from '../venue/VenueKit';
import { TestVenueProvider } from '../venue/venue.testkit';
import { PreLiquidationStopPanel, type PreLiquidationStopView } from './PreLiquidationStop';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ASOF = '2026-12-22T00:00:00.000Z';
let turn = 0;
let owner = '';
const MARKET = {
  symbol: 'ETH-PERP',
  kind: 'perpetual',
  baseAsset: 'ETH',
  quoteAsset: 'USDC',
  tickSize: '0.1',
  triggerSources: ['mark'],
  mark: { known: true, value: '2600' },
} as VenueMarket;
const LONG = {
  symbol: 'ETH-PERP',
  side: 'long',
  size: '0.3',
  entryPrice: '2600',
  markPrice: '2600',
  margin: '78',
  maintenanceMargin: { known: true, value: '4.68' },
  liquidationPrice: { known: true, value: '2350' },
} as VenuePosition;
const RESTING = {
  level: '50',
  protection: {
    id: 'p-1',
    role: 'stop_loss',
    kind: 'stop_loss',
    symbol: 'ETH-PERP',
    side: 'sell',
    quantity: '0.3',
    triggerSource: 'mark',
    triggerPrice: '2371.2',
    restsOn: 'venue',
    status: 'armed',
    actionKey: 'protection:pls',
    clientOrderId: 'pls-5000-1',
    venueClientOrderId: '0x01',
  } as ProtectionView,
} satisfies PreLiquidationStopView;
const stopOrder = {
  symbol: 'ETH-PERP',
  venueClientOrderId: '0x01',
  side: 'sell',
  remaining: '0.3',
  status: 'open',
  reduceOnly: true,
  trigger: { price: '2371.2', source: 'mark', role: 'stop_loss', state: 'waiting', triggeredAt: null, failure: null },
} as VenueOrder;

const world = { position: LONG, orders: [] as VenueOrder[], protections: [] as ProtectionView[], back: null as VenueOrder | null };
const read = (value: unknown) => Promise.resolve({ ok: true, data: { asOf: ASOF, value } });
const createProtection = vi.fn();
const submit = vi.fn();
const api = {
  createProtection,
  submit,
  positions: () => read([world.position]),
  openOrders: () => read(world.orders),
  orderByClientId: () => read(world.back),
  protections: () => Promise.resolve({ ok: true, data: { protections: world.protections } }),
};
const run = vi.fn<RunAction>();
const prepared = (actionKey: string) => ({
  ok: true,
  data: {
    restsOn: 'venue',
    actionKey,
    prepared: {
      digest: `0x${'ab'.repeat(32)}`,
      typedData: {
        domain: {},
        types: { Order: [{ name: 'symbol', type: 'string' }] },
        primaryType: 'Order',
        message: { symbol: 'ETH-PERP' },
      },
      signer: { role: 'owner', address: owner },
      venueClientOrderId: '0x01',
      nonce: 1,
    },
  },
});
const accepted = { ok: true, data: { outcome: { definite: true, accepted: true, order: { status: 'open' } } } };

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers({ now: new Date(ASOF) });
  exitSignatures.clear();
  turn += 1;
  owner = `0x${String(turn).padStart(40, '5')}`;
  Object.assign(world, { position: LONG, orders: [], protections: [], back: null });
  createProtection.mockReset().mockImplementation(() => Promise.resolve(prepared('protection:pls')));
  submit.mockReset().mockResolvedValue(accepted);
  run
    .mockReset()
    .mockResolvedValue({ kind: 'outcome', reused: false, clientOrderId: null, nonce: '1', outcome: accepted.data.outcome } as never);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === name)!;
const press = async (name: string) => {
  await act(async () => button(name).click());
  await pass(10);
};
const confirm = async (name: string) => {
  await pass(700);
  await press(name);
};
const review = (id: string) => document.querySelector(`[data-testid="protect-${id}-review"]`);
const said = () => document.querySelector('[data-testid="pre-liquidation-stop-said"]')?.textContent;
function show(stop?: PreLiquidationStopView) {
  const venue = { id: 'test', name: 'TEST venue' };
  return act(async () =>
    root.render(
      <TestPolledProvider value={() => ({ data: false, failure: null, reload: () => undefined }) as never}>
        <TestVenueProvider
          api={api}
          wallet={{ status: 'connected', address: owner, sign: () => Promise.resolve({ status: 'signed', signature: '0xsig' }) }}
        >
          <PreLiquidationStopPanel
            owner={owner}
            position={world.position}
            venue={venue}
            desk={venue}
            market={MARKET}
            stop={stop}
            builder={null}
            run={run}
            onDone={() => undefined}
            onClose={() => undefined}
          />
        </TestVenueProvider>
      </TestPolledProvider>,
    ),
  );
}
async function atHalf() {
  const box = document.querySelector<HTMLInputElement>('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, '50');
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await press('Set stop');
}

// Catches: a protective stop placed by the first press; the request is valid, so only the press shows that nobody confirmed it.
it('a stop is reviewed as one, with the position it closes, before anything is prepared', async () => {
  await show();
  await atHalf();
  expect(review('arm')?.textContent).toContain('Review your Stop loss on ETH-PERP');
  expect(review('arm')?.querySelector('[data-line="trigger"]')?.getAttribute('data-value')).toBe('2371.2');
  expect(review('arm')?.querySelector('[data-line="covers"]')?.getAttribute('data-value')).toBe('whole');
  expect(createProtection).not.toHaveBeenCalled();
  await confirm('Confirm exit order');
  expect(createProtection).toHaveBeenCalledOnce();
  expect(createProtection.mock.calls[0]![0]).toMatchObject({ kind: 'stop_loss', side: 'sell', quantity: '0.3', triggerPrice: '2371.2' });
  expect(submit).toHaveBeenCalledOnce();
});

// Catches: a stop sized for a position that has grown since, resting on part of it while the panel says it is covered.
it('a position that changed while the review was open is shown again, with the stop worked out for it', async () => {
  await show();
  await atHalf();
  world.position = { ...LONG, size: '0.6', margin: '156', maintenanceMargin: { known: true, value: '9.36' } };
  await confirm('Confirm exit order');
  expect(createProtection).not.toHaveBeenCalled();
  expect(review('arm')?.querySelector('[data-testid="send-review-changed"]')).not.toBeNull();
  await confirm('Confirm exit order');
  expect(createProtection.mock.calls[0]![0]).toMatchObject({ quantity: '0.6' });
});

// Catches: a stop nobody answered for placed a second time under a new id, so two of them close the position.
it('after no answer, the same stop is asked about under the same id and never as a second one', async () => {
  submit.mockResolvedValueOnce({ ok: false, reason: 'uncertain', message: 'TEST lost' });
  await show();
  await atHalf();
  await confirm('Confirm exit order');
  expect(said()).not.toContain('Set:');
  await press('Set stop');
  await confirm('Confirm exit order');
  const ids = createProtection.mock.calls.map(([request]) => request.clientOrderId);
  expect(ids).toEqual([ids[0], ids[0]]);
  expect(submit.mock.calls[1]).toEqual(submit.mock.calls[0]);
});

// Catches: the only stop on a position removed at one press, saying nothing about what is left.
it('removing it says the position is left with no stop, and sends once, after Confirm', async () => {
  Object.assign(world, { orders: [stopOrder], protections: [RESTING.protection] });
  await show(RESTING);
  await press('Remove stop');
  expect(review('cancel')?.querySelector('[data-testid="leaves-less-stop"]')?.textContent).toBe(
    'This leaves your long position of 0.3 ETH with no stop.',
  );
  expect(run).not.toHaveBeenCalled();
  await confirm('Confirm cancel');
  expect(run).toHaveBeenCalledExactlyOnceWith(
    { kind: 'cancel_order', symbol: 'ETH-PERP', clientOrderKey: 'protection:pls' },
    { venueId: 'test', removesStop: true },
  );
});
