// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { OrderIntent, ProtectionView, VenueMarket, VenueOrder, VenuePosition } from '../../venue-api';
import { recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import { ReverseDialog } from './VenueProtect';
import { TestVenueProvider } from '../../venue/venue.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { preview } = vi.hoisted(() => ({ preview: vi.fn() }));

const OWNER = '0x1111111111111111111111111111111111111111';
const ETH: VenueMarket = {
  symbol: 'ETH-PERP',
  kind: 'perpetual',
  baseAsset: 'ETH',
  quoteAsset: 'USDC',
  orderTypes: ['market', 'limit'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: ['isolated'],
  maxLeverageBps: 100_000,
  tickSize: '0.1',
  lotSize: '0.001',
  makerFeeBps: { known: true, value: '1' },
  takerFeeBps: { known: true, value: '3' },
  listedBy: { known: true, value: { kind: 'venue', name: 'TEST Venue' } },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: true, value: '24/7' },
  feed: { known: false },
  session: { known: false },
  contractSize: { known: true, value: '1' },
  mark: { known: true, value: '3000' },
  funding: { known: false },
};
const usdc = (amount: string) => ({ known: true, value: { asset: 'USDC', amount } });

function answer(intent: OrderIntent) {
  const both = intent.amount === '0.06';
  return {
    ok: true,
    data: {
      venueId: 'hyperliquid',
      asOf: '2026-12-05T00:00:00Z',
      value: {
        symbol: 'ETH-PERP',
        kind: 'perpetual',
        lock: { asset: 'USDC', amount: '0' },
        role: 'taker',
        venueFee: usdc(intent.reduceOnly ? '0.0401' : '0.0402'),
        builderFee: usdc(intent.reduceOnly ? '0.0101' : '0.0102'),
        perpetual: {
          leverageBps: 100_000,
          marginMode: 'isolated',
          initialMargin: { known: true, value: both ? '8.955' : '0' },
          liquidationPrice: both ? { known: true, value: '3240.5' } : { known: false },
        },
      },
    },
  };
}

let long: VenuePosition;
let stop: VenueOrder;
let now: { positions: VenuePosition[]; orders: VenueOrder[]; protections: ProtectionView[]; read: boolean };
const read =
  <T,>(value: T) =>
  async () =>
    now.read ? { ok: true, data: { asOf: '2026-12-05T00:00:00Z', value } } : { ok: false, reason: 'unreachable', message: 'TEST down' };
const onDone = vi.fn();
const onSetStop = vi.fn();
let host: HTMLDivElement;
let root: Root;
const run = vi.fn();

beforeAll(async () => {
  const venue = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });
  long = { ...venue.positions.find((p) => p.side === 'long')!, symbol: 'ETH-PERP', size: '0.03' };
  const resting = venue.orders.find((o) => o.trigger?.role === 'stop_loss')!;
  stop = { ...resting, symbol: 'ETH-PERP', side: 'sell', reduceOnly: true, trigger: { ...resting.trigger!, state: 'waiting' } };
});
beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-05T00:00:00Z') });
  now = { positions: [long], orders: [], protections: [], read: true };
  onDone.mockReset();
  onSetStop.mockReset();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  run.mockReset();
  run.mockResolvedValue({ kind: 'refused', code: 'test', message: 'TEST', beforeWallet: true });
  preview.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const press = async (name: string) => {
  await pass(700);
  await act(async () => key(name)!.click());
  await pass(10);
};
const words = (testId: string) => document.querySelector(`[data-testid="${testId}"]`)?.textContent ?? null;
const priced = () => preview.mockImplementation(async (_owner: string, intent: OrderIntent) => answer(intent));
const accepted = (filled: string) => ({
  kind: 'outcome',
  outcome: { definite: true, accepted: true, order: { filled } },
  reused: false,
  clientOrderId: null,
  nonce: '1',
});
const together = (closed: string, opened: string) => ({
  ...accepted(closed),
  outcome: { definite: true, accepted: true, legs: [accepted(closed).outcome, accepted(opened).outcome] },
});
const open = async (given: Partial<ComponentProps<typeof ReverseDialog>> = {}) => {
  await act(async () =>
    root.render(
      <TestVenueProvider
        api={{
          preview,
          positions: () => read(now.positions)(),
          openOrders: () => read(now.orders)(),
          protections: async () => ({ ok: true, data: { protections: now.protections } }),
        }}
      >
        <ReverseDialog
          snapshot={long}
          live={long}
          market={ETH}
          owner={OWNER}
          run={run}
          together={false}
          worstPrice={() => '2985'}
          onDone={onDone}
          onClose={vi.fn()}
          onSetStop={onSetStop}
          {...given}
        />
      </TestVenueProvider>,
    ),
  );
  await pass(10);
};
const key = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);
const lines = () =>
  Object.fromEntries(
    [...document.querySelectorAll<HTMLElement>('[data-testid="reverse-cost"] [data-line]')].map((l) => [l.dataset.line, l.textContent]),
  );

it('shows the price, fees, margin and liquidation price, and signs at the price it showed', async () => {
  preview.mockImplementation(async (_owner: string, intent: OrderIntent) => answer(intent));
  await open();
  expect(lines()).toEqual({
    'worst-price': '2,985 USDC',
    'close-venue-fee': '0.0401 USDC',
    'close-builder-fee': '0.0101 USDC',
    'open-venue-fee': '0.0402 USDC',
    'open-builder-fee': '0.0102 USDC',
    margin: '8.955 USDC',
    liquidation: '3,240.5 USDC',
  });
  expect(run).not.toHaveBeenCalled();
  await press('Sign the reverse');
  expect(run.mock.calls[0]![0]).toMatchObject({ side: 'sell', amount: '0.03', price: '2985', reduceOnly: true });
});

it('offers no key to sign until the figures are read, and none when an order is refused', async () => {
  preview.mockReturnValue(new Promise(() => {}));
  await open();
  expect(key('Sign the reverse')).toBeUndefined();
  act(() => root.unmount());
  root = createRoot(host);
  preview.mockResolvedValue({ ok: false, reason: 'refused', code: 'trade.close_slippage_unset', message: 'TEST refusal' });
  await open();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('TEST refusal');
  expect(key('Sign the reverse')).toBeUndefined();
  preview.mockImplementation(async (_owner: string, intent: OrderIntent) => answer(intent));
  await press('Read again');
  expect(key('Sign the reverse')).toBeDefined();
});

it('says the new position is not known when the venue previews each order but not both as one', async () => {
  preview.mockImplementation(async (_owner: string, intent: OrderIntent) =>
    intent.amount === '0.06' ? { ok: false, reason: 'refused', message: 'above the largest order' } : answer(intent),
  );
  await open();
  expect(lines()).toMatchObject({ 'open-venue-fee': '0.0402 USDC', margin: 'not known', liquidation: 'not known' });
  expect(key('Sign the reverse')).toBeDefined();
});

// Catches: a reverse signed for the size the row showed, after the position had grown or part of it had closed.
it('a position that changed since is shown again, at its new size and price, before anything is signed', async () => {
  priced();
  await open();
  now.positions = [{ ...long, size: '0.02' }];
  await press('Sign the reverse');
  expect(run).not.toHaveBeenCalled();
  expect(words('send-review-changed')).not.toBeNull();
  expect(words('reverse-dialog')).toContain('0.02 ETH');
  await press('Sign the reverse');
  expect(run.mock.calls[0]![0]).toMatchObject({ amount: '0.02', reduceOnly: true });
});

// Catches: a reverse of a position that is gone, which opens a new one on the other side.
it('signs nothing for a position that is gone or cannot be read, and says so', async () => {
  priced();
  await open();
  now.positions = [];
  await press('Sign the reverse');
  expect(words('send-review-problem')).toContain('no longer open on this side');
  now.read = false;
  await press('Sign the reverse');
  expect(words('send-review-problem')).toContain('could not be read, so nothing was signed');
  expect(run).not.toHaveBeenCalled();
});

// Catches: a long's stop left behind by the reverse, with the new short open and nothing said about it.
it('says the new position opens with no stop when a stop protects the old one, on the venue or on our engine', async () => {
  priced();
  now.orders = [stop];
  await open();
  expect(words('reverse-leaves-no-stop')).toBe(
    'Your stop and any target end with the long: the venue drops them when it closes. The new short starts with no protection, and this window offers its stop next.',
  );
  act(() => root.unmount());
  root = createRoot(host);
  now.orders = [];
  now.protections = [
    {
      id: 'p-1',
      symbol: 'ETH-PERP',
      side: 'sell',
      role: 'stop_loss',
      restsOn: 'engine',
      status: 'armed',
      quantity: '0.03',
    } as ProtectionView,
  ];
  await open();
  expect(words('reverse-leaves-no-stop')).not.toBeNull();
  act(() => root.unmount());
  root = createRoot(host);
  now.protections = [];
  await open();
  expect(words('reverse-leaves-no-stop')).toBeNull();
  expect(words('reverse-starts-bare')).toContain('The new short starts with no protection');
});

// Catches: a reverse sent as two signatures seconds apart where one will do, or a window that keeps its sign key and old figures after it went; each order alone is well typed.
it.each([
  ['0.03', 'Reversed: now 0.03 ETH short.'],
  ['0.02', 'Reversed in part: now 0.02 ETH short, not the 0.03 ETH asked for. The rest did not fill and is cancelled.'],
])('one confirm sends both orders as one action; with %s open it says so and offers the stop next', async (opened, said) => {
  priced();
  run.mockResolvedValue(together('0.03', opened));
  await open({ together: true });
  await press('Sign the reverse');
  expect(run).toHaveBeenCalledTimes(1);
  expect(run.mock.calls[0]![0]).toMatchObject({
    kind: 'place_orders',
    orders: [
      { side: 'sell', amount: '0.03', reduceOnly: true },
      { side: 'sell', amount: '0.03', reduceOnly: false },
    ],
  });
  expect(key('Sign the reverse')).toBeUndefined();
  expect(words('reverse-cost')).toBeNull();
  const short: VenuePosition = { ...long, side: 'short', size: opened };
  await open({ together: true, live: short });
  expect(words('reverse-outcome')).toBe(said);
  expect(words('reverse-dialog')).not.toContain('then open');
  expect(words('reverse-now-bare')).toContain('This short has no stop');
  await press('Set a stop for the short');
  expect(onSetStop).toHaveBeenCalledWith(short);
});

// Catches: a reverse signed whose open the venue refuses as too small, so the trader ends closed and not turned round; the minimum is a figure no type checks.
it('a new side under the venue’s smallest order is said before anything is signed', async () => {
  priced();
  now.positions = [{ ...long, markPrice: '3000' }];
  await open({ market: { ...ETH, minOrderNotional: '100' } });
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('under this venue’s smallest order of 100 USDC');
  expect(key('Sign the reverse')).toBeUndefined();
  expect(run).not.toHaveBeenCalled();
});

// Catches: "nothing changed" said of an order the venue may have taken.
it('says a close or an open with no answer is unknown, and never that nothing changed', async () => {
  priced();
  run.mockResolvedValue({ kind: 'unknown', clientOrderId: null, nonce: '1' });
  await open();
  await press('Sign the reverse');
  expect(run).toHaveBeenCalledTimes(1);
  expect(words('reverse-problem')).toContain('no definite answer to the close, so the open was not sent');
  expect(words('reverse-problem')).not.toMatch(/nothing changed/i);
  expect(key('Read again')).toBeUndefined();
  act(() => root.unmount());
  root = createRoot(host);
  run.mockReset();
  run.mockResolvedValueOnce(accepted('0.03')).mockRejectedValueOnce(new Error('TEST gone'));
  await open();
  await press('Sign the reverse');
  expect(run).toHaveBeenCalledTimes(2);
  expect(words('reverse-problem')).toContain('Check your position before you trade again');
  expect(onDone).toHaveBeenCalled();
});

// Catches: a double press that closes once and opens twice.
it('two presses sign one reverse', async () => {
  priced();
  run.mockResolvedValue(accepted('0.03'));
  await open();
  await pass(700);
  await act(async () => {
    key('Sign the reverse')!.click();
    key('Sign the reverse')!.click();
  });
  await pass(10);
  expect(run.mock.calls.map(([intent]) => [intent.reduceOnly, intent.amount])).toEqual([
    [true, '0.03'],
    [false, '0.03'],
  ]);
  expect(words('reverse-outcome')).not.toBeNull();
});
