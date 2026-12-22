// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { venueSubAccountAssetSchema } from '@intafaced/contracts/trade-venue-door';
import { TestResourceProvider } from '../../../shared/resource';
import { TestPolledProvider, TestWalletProvider } from '../../protocol';
import { TestSessionProvider } from '../../session';
import type { VenueIntent, VenueMarket, VenueOrder, VenuePosition, VenueUp } from '../venue-api';
import type { ActionResult, RunAction } from '../venue/VenueKit';
import { TestVenueProvider } from '../venue/venue.testkit';
import { AllVenuesPositions } from './AllVenuesPositions';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(x: Partial<T>): T => x as T;
const ASOF = '2026-12-22T00:00:00.000Z';
const SUB = '0x00000000000000000000000000000000000000a1';
const health = { state: 'up' };
const STATUS = partial<VenueUp>({
  enabled: true,
  available: true,
  test: true,
  chainId: 998,
  venue: { id: 'venue-a', displayName: 'TEST venue A', proofLevel: 'simulator' },
  builder: { address: '0x00000000000000000000000000000000000000fe', feeBps: '5' },
  closeSlippageBps: 100,
  venues: [
    { venueId: 'venue-a', displayName: 'TEST venue A', test: true, health },
    {
      venueId: 'venue-b',
      displayName: 'TEST venue B',
      test: true,
      health,
      positionModes: ['one_way', 'hedge'],
      positionMoves: true,
      marginAsset: venueSubAccountAssetSchema.parse('USDC'),
    },
  ],
});
const held = (side: 'long' | 'short', size: string) =>
  ({
    symbol: 'BTC-PERP',
    side,
    size,
    entryPrice: '60000',
    markPrice: '60000',
    leverageBps: 100_000,
    marginMode: 'isolated',
    margin: '120',
    unrealisedPnl: '0',
    liquidationPrice: { known: true, value: '55000' },
  }) as VenuePosition;
const MARKET = partial<VenueMarket>({
  symbol: 'BTC-PERP',
  kind: 'perpetual',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  tickSize: '1',
  lotSize: '0.001',
  maxLeverageBps: 400_000,
  orderTypes: ['limit', 'market'],
  session: { known: false },
});
const MARGIN = {
  margin: '120',
  minimumMargin: '60',
  removable: '60',
  free: '900',
  asset: 'USDC',
  rule: 'TEST rule',
  liquidationPrice: { known: true, value: '55000' },
};

type At = { venueId?: string; subAccount?: string };
const world = {
  positions: {} as Record<string, VenuePosition[]>,
  approved: {} as Record<string, string>,
  settled: null as VenueOrder | null,
};
const said = <T,>(value: T) => ({ ok: true as const, data: { asOf: ASOF, value } });
const api = {
  positions: async (_owner: string, _signal: unknown, at: At = {}) =>
    said(at.subAccount ? [] : (world.positions[at.venueId ?? 'venue-a'] ?? [])),
  markets: async () => said([MARKET]),
  fills: async () => said([]),
  balances: async () => said([{ asset: 'USDC', free: '900', locked: '0', total: '900' }]),
  builderFeeApproval: async (_owner: string, _signal: unknown, venueId: string) => said(world.approved[venueId] ?? '0'),
  leverageChange: async () =>
    said({ positionSize: '0.02', leverageBps: 50_000, marginMode: 'isolated', marginNow: '120', marginAfter: '240', difference: '120' }),
  isolatedMargin: async () => said(MARGIN),
  positionMode: async () => said('one_way'),
  orderByClientId: async () => said(world.settled),
  ordersByClientIdOn: async () => said(world.settled),
  preview: async () => ({ ok: false, reason: 'refused', message: 'TEST no quote' }),
};
const polled = (key: string) => {
  const all = Object.entries(world.positions);
  if (key.startsWith('positions-markets:')) return { 'venue-a': [MARKET], 'venue-b': [MARKET] };
  if (key.startsWith('positions:'))
    return all.map(([id, value]) => ({
      venue: {
        id,
        name: id === 'venue-a' ? 'TEST venue A' : 'TEST venue B',
        down: null,
        modes: id === 'venue-a' ? ['one_way'] : ['one_way', 'hedge'],
        moves: id !== 'venue-a',
        marginAsset: id === 'venue-a' ? null : 'USDC',
      },
      positions: { asOf: ASOF, value },
      fills: [],
      failure: null,
    }));
  if (key.startsWith('isolated-margin:')) return { asOf: ASOF, value: MARGIN };
  if (key.startsWith('position-mode:')) return { asOf: ASOF, value: 'one_way' };
  if (key.startsWith('subs:')) return { asOf: ASOF, value: key.endsWith('venue-b') ? [{ subAccount: SUB, name: 'TEST savings' }] : [] };
  if (key.startsWith('main-b:') || key.startsWith('sub-b:')) return { asOf: ASOF, value: [] };
  return null;
};

const filled = (id = '0xfeed'): ActionResult =>
  ({
    kind: 'outcome',
    reused: false,
    clientOrderId: id,
    nonce: '1',
    outcome: { definite: true, accepted: true, venueRef: null, order: { status: 'filled' } },
  }) as never;
const run = vi.fn<RunAction>();
let owners = 0;
let host: HTMLDivElement;
let root: Root;

const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
async function draw() {
  owners += 1;
  const address = `0x${String(owners).padStart(40, '0')}`;
  const wallet = {
    status: 'connected',
    wallets: [],
    connected: null,
    address,
    chainId: 998,
    guard: { ok: true, observed: 998, configured: 998 },
    problem: null,
    connect: async () => undefined,
    disconnect: () => undefined,
    switchNetwork: async () => undefined,
  };
  await act(async () =>
    root.render(
      <TestResourceProvider
        value={(_load, key) => ({
          resource: key.startsWith('embedded-wallet-address:')
            ? { status: 'ready', data: { wallet: null } as never }
            : { status: 'loading' },
          reload: () => undefined,
        })}
      >
        <TestWalletProvider value={wallet as never}>
          <TestPolledProvider value={(_load, key) => ({ data: polled(key), failure: null, reload: () => undefined }) as never}>
            <TestVenueProvider api={api}>
              <TestSessionProvider value={{ userId: 'u-1', api: { call: () => new Promise(() => undefined) } }}>
                <AllVenuesPositions status={STATUS} run={run} />
              </TestSessionProvider>
            </TestVenueProvider>
          </TestPolledProvider>
        </TestWalletProvider>
      </TestResourceProvider>,
    ),
  );
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: new Date(ASOF) });
  Object.assign(world, {
    positions: { 'venue-a': [held('long', '0.01')], 'venue-b': [held('short', '0.02')] },
    approved: { 'venue-a': '5', 'venue-b': '5' },
    settled: null,
  });
  run.mockReset().mockImplementation(async () => filled());
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const find = (testId: string) => document.querySelector(`[data-testid="${testId}"]`);
const button = (name: string, within = 'body') =>
  [...document.querySelector(within)!.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);
async function press(name: string, within?: string) {
  const found = button(name, within);
  if (!found) throw new Error(`no button named ${name}`);
  await act(async () => void found.click());
  await pass(10);
}
async function type(label: string, value: string, within = 'body') {
  const input = document.querySelector(within)!.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const line = (review: string, name: string) => find(review)?.querySelector(`[data-line="${name}"]`)?.textContent;
const B = 'tr[data-venue="venue-b"]';
const SUBS_B = '[data-testid="positions-subs"][data-venue="venue-b"]';

const CHANGES: {
  change: string;
  ready?: () => Promise<void>;
  key: [name: string, within?: string];
  review: string;
  says: [line: string, text: string][];
  back: string;
  confirm: string;
  sends: Partial<VenueIntent>;
}[] = [
  {
    change: 'a new leverage',
    ready: async () => {
      await press('Change leverage', B);
      await type('New leverage (x)', '5');
    },
    key: ['Review the change'],
    review: 'leverage-review',
    says: [['margin-after', '240']],
    back: 'Cancel',
    confirm: 'Confirm leverage',
    sends: { kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 50_000, marginMode: 'isolated' },
  },
  {
    change: 'margin added',
    ready: async () => {
      await press('Margin', B);
      await type('Amount (USDC)', '10');
    },
    key: ['Add margin'],
    review: 'isolated-margin-review',
    says: [
      ['margin-after', '130 USDC'],
      ['free-after', '890 USDC'],
    ],
    back: 'Cancel',
    confirm: 'Confirm add margin',
    sends: { kind: 'update_isolated_margin', direction: 'add', amount: '10' },
  },
  {
    change: 'margin removed',
    ready: async () => {
      await press('Margin', B);
      await type('Amount (USDC)', '10');
    },
    key: ['Remove margin'],
    review: 'isolated-margin-review',
    says: [['margin-after', '110 USDC']],
    back: 'Cancel',
    confirm: 'Confirm remove margin',
    sends: { kind: 'update_isolated_margin', direction: 'remove', amount: '10' },
  },
  {
    change: 'a position mode',
    key: ['Switch BTC-PERP to Hedge'],
    review: 'position-mode-review',
    says: [['mode-after', 'Hedge']],
    back: 'Cancel',
    confirm: 'Confirm mode',
    sends: { kind: 'set_position_mode', mode: 'hedge' },
  },
  {
    change: 'margin moved to a sub-account',
    ready: () => type('USDC to move', '10', SUBS_B),
    key: ['Move margin', SUBS_B],
    review: 'sub-account-review',
    says: [
      ['to', 'TEST savings'],
      ['left', '890 USDC'],
    ],
    back: 'Cancel',
    confirm: 'Confirm move',
    sends: { kind: 'sub_account_transfer', subAccount: SUB, direction: 'into_sub_account', amount: '10' },
  },
  {
    change: 'a position moved to a sub-account',
    key: ['Move position', SUBS_B],
    review: 'position-move-review',
    says: [['position', 'Short 0.02 BTC-PERP']],
    back: 'Cancel',
    confirm: 'Confirm move',
    sends: { kind: 'move_position', subAccount: SUB, symbol: 'BTC-PERP' },
  },
];

describe('a change to a position on any venue is reviewed before the venue hears of it', () => {
  // Catches: a leverage, margin or mode change sent by its first press; every intent is valid, so only the press shows it.
  it.each(CHANGES)('$change: nothing until Confirm, nothing when kept, then once and on that venue', async (one) => {
    await draw();
    await one.ready?.();
    await press(...one.key);
    for (const [name, text] of one.says) expect(line(one.review, name), name).toBe(text);
    await press(one.back, `[data-testid="${one.review}"]`);
    expect(find(one.review)).toBeNull();
    expect(run).not.toHaveBeenCalled();
    await press(...one.key);
    await pass(700);
    await press(one.confirm);
    expect(run).toHaveBeenCalledOnce();
    expect(run.mock.calls[0]![0]).toMatchObject(one.sends);
    expect(run.mock.calls[0]![1]).toMatchObject({ venueId: 'venue-b' });
  });

  // Catches: a change nobody answered sent again under a new id; both are valid intents with a string for a key.
  it.each(CHANGES)('$change: after no answer the same press asks about the same change', async (one) => {
    run.mockResolvedValueOnce({ kind: 'unknown', clientOrderId: null, nonce: null });
    await draw();
    await one.ready?.();
    for (let i = 0; i < 2; i += 1) {
      await press(...one.key);
      await pass(700);
      await press(one.confirm);
    }
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[1]).toEqual(run.mock.calls[0]);
  });

  // Catches: a review that offers to remove more margin than the venue lets go, or shows a margin below zero.
  it('more margin than can be removed opens no review and says how much can', async () => {
    await draw();
    await press('Margin', B);
    await type('Amount (USDC)', '61');
    await press('Remove margin');
    expect(find('isolated-margin-review')).toBeNull();
    expect(find('position-margin-problem')?.textContent).toContain('at most 60 USDC');
    expect(run).not.toHaveBeenCalled();
  });
});

const closes = () =>
  run.mock.calls.flatMap(([intent, opts]) => (intent.kind === 'place_order' ? [{ ...intent, venueId: opts?.venueId }] : []));
const openCloseAll = () => press('Close all positions');
async function confirmClose(count: number) {
  await pass(700);
  await press(`Confirm and close ${count}`);
}

describe('closing every position is one review of every venue', () => {
  // Catches: two venues' positions on the same market taken for one, so one closes twice and the other not at all.
  it('names each position on its own venue, sends nothing until Confirm, then closes each once', async () => {
    await draw();
    await openCloseAll();
    const rows = [...find('venue-flatten-review')!.querySelectorAll('li')];
    expect(rows.map((li) => [li.dataset.venue, li.querySelector<HTMLElement>('[data-line="close-size"]')?.dataset.value])).toEqual([
      ['venue-a', '0.01'],
      ['venue-b', '0.02'],
    ]);
    expect(run).not.toHaveBeenCalled();
    await confirmClose(2);
    expect(closes()).toMatchObject([
      { venueId: 'venue-a', side: 'sell', amount: '0.01', reduceOnly: true, timeInForce: 'IOC' },
      { venueId: 'venue-b', side: 'buy', amount: '0.02', reduceOnly: true, timeInForce: 'IOC' },
    ]);
    expect(new Set(closes().map((c) => c.clientOrderKey)).size).toBe(2);
  });

  // Catches: a close confirmed for one size and sent for another after the position changed under the review.
  it('shows the review again when a position changed since it was read', async () => {
    await draw();
    await openCloseAll();
    world.positions['venue-b'] = [held('short', '0.03')];
    await confirmClose(2);
    expect(run).not.toHaveBeenCalled();
    expect(find('send-review-changed')).not.toBeNull();
    await confirmClose(2);
    expect(closes().map((c) => c.amount)).toEqual(['0.01', '0.03']);
  });

  // Catches: a lost answer that becomes a second close under a new id, closing the same position twice.
  it('a close with no answer is asked about under the same id until the venue settles it, and is new after that', async () => {
    run.mockImplementation(async (_intent, opts) =>
      opts?.venueId === 'venue-b' ? { kind: 'unknown', clientOrderId: '0xb', nonce: null } : filled(),
    );
    await draw();
    await openCloseAll();
    await confirmClose(2);
    world.positions['venue-a'] = [];
    await openCloseAll();
    expect(find('venue-flatten-review')!.querySelector('[data-checking]')?.textContent).toContain('it never sends a second one');
    await confirmClose(1);
    const [, first, again] = closes();
    expect(again).toEqual(first);
    world.settled = { status: 'canceled' } as VenueOrder;
    await openCloseAll();
    await confirmClose(1);
    expect(closes()[3]!.clientOrderKey).not.toBe(first!.clientOrderKey);
  });

  // Catches: closes sent on a venue whose fee approval was refused, or a refusal on one venue stopping the other.
  it('signs a missing fee approval first, and a refusal there stops only that venue', async () => {
    world.approved['venue-b'] = '0';
    run.mockImplementation(async (intent) => (intent.kind === 'approve_builder_fee' ? { kind: 'rejected' } : filled()));
    await draw();
    await openCloseAll();
    expect([...document.querySelectorAll<HTMLElement>('[data-approve-venue]')].map((p) => p.dataset.approveVenue)).toEqual(['venue-b']);
    await confirmClose(2);
    expect(run.mock.calls.map(([intent, opts]) => [intent.kind, opts?.venueId])).toEqual([
      ['approve_builder_fee', 'venue-b'],
      ['place_order', 'venue-a'],
    ]);
  });

  // Catches: an empty review with a Confirm that closes nothing.
  it('with nothing open it says so and opens no review', async () => {
    await draw();
    world.positions = { 'venue-a': [], 'venue-b': [] };
    await openCloseAll();
    expect(find('venue-flatten-review')).toBeNull();
    expect(find('positions-close-all-problem')?.textContent).toBe('There are no open positions to close.');
  });
});
