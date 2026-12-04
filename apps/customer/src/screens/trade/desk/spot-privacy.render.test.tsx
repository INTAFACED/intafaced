// @vitest-environment happy-dom
// Privacy mode on the Spot desk: every balance, order and fill a Spot part shows is drawn as the mask while the desk around
// it has privacy on, and no figure is left in the markup (no data-amount, no screen-reader label); with it off, each part
// shows the venue's figures as today. The account is the venue's own recorded answer (a PURR buy resting on the venue).
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { HIDDEN_MASK } from '@intafaced/ui/lit';
import type { AsOf, VenueBalance, VenueFill, VenueMarket, VenueOrder, VenueUp } from '../../../features/trade/venue-api';
import { recordedVenueAccount, type RecordedVenueAccount } from '../../../features/trade/venue/recorded-venue.testkit';
import { DeskViewProvider } from '../futures/desk-view';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { reads, priceLines, OWNER } = vi.hoisted(() => ({
  /** What each shared venue read answers, by its key's start; set per test. */
  reads: new Map<string, unknown>(),
  /** Every set of lines the chart was asked to draw. */
  priceLines: [] as { title?: string }[][],
  OWNER: '0x1111111111111111111111111111111111111111',
}));

vi.mock('../../../features/trade/venue/shared-read', async (original) => ({
  ...(await original<typeof import('../../../features/trade/venue/shared-read')>()),
  useVenueRead: (_fn: unknown, key: string) => {
    for (const [start, data] of reads) if (key.startsWith(start)) return { data, failure: null, reload: vi.fn() };
    return { data: null, failure: null, reload: vi.fn() };
  },
}));
vi.mock('../../../features/trade/venue/VenueKit', async (original) => ({
  ...(await original<typeof import('../../../features/trade/venue/VenueKit')>()),
  useOwner: () => OWNER,
  useVenueApi: () => new Proxy({}, { get: () => async () => ({ ok: false, reason: 'unreachable' }) }),
  useVenueActions: () => ({ run: vi.fn() }),
}));
vi.mock('../../../features/trade/venue/VenueSession', () => ({ DeskSessionLine: () => null }));
vi.mock('../../../features/protocol/wallet/WalletProvider', async (original) => ({
  ...(await original<typeof import('../../../features/protocol/wallet/WalletProvider')>()),
  useWallet: () => ({ status: 'disconnected', address: null, guard: null, wallets: [] }),
}));
vi.mock('../../../features/protocol/venue-wallet/connect-wallet', async (original) => ({
  ...(await original<typeof import('../../../features/protocol/venue-wallet/connect-wallet')>()),
  useConnectWallet: () => async () => ({ ok: true }),
}));
vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
vi.mock('../../../data/hooks', async (original) => ({
  ...(await original<typeof import('../../../data/hooks')>()),
  useDataEnv: () => ({ poller: { recordExternalRequest: () => undefined } }),
}));
vi.mock('../../charts/owner-values', async (original) => ({
  ...(await original<typeof import('../../charts/owner-values')>()),
  useChartOwnerCounts: () => ({ status: 'loading' }),
}));
vi.mock('../../../shared/chart-overlay', async (original) => ({
  ...(await original<typeof import('../../../shared/chart-overlay')>()),
  useChartOverlay: () => undefined,
  useChartPriceLines: (_host: unknown, lines: { title?: string }[]) => void priceLines.push([...lines]),
}));

const { BalanceTable, FillsTable, OrdersTable } = await import('../../../features/trade/venue/VenueKit');
const { SpotShortOffer } = await import('../../../features/trade/account/AccountMode');
const { VenueAccountPanel, WithdrawalLine } = await import('./VenueAccountPanel');
const { TicketOutcome, useNotEnoughFree } = await import('./VenueSideForm');
const { OneClickBar } = await import('./OneClick');
const { VenueOrderFlow } = await import('./VenueOrderFlow');
const { VenueChartOrders } = await import('./VenueChartOrders');
const { VenueConditionalOrders } = await import('./VenueConditionalOrders');
const { flowMarketOf } = await import('./venue-flow');

const ASOF = '2026-12-04T00:00:00.000Z';
const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'hyperliquid', displayName: 'TEST venue', proofLevel: 'simulator' },
  chainId: 84532,
  builder: null,
  test: true,
};

/** The recorded account with the PURR buy resting: USDC 38.6645 free and 11.3355 locked; the order 5 PURR at 2.2671. */
let venue: RecordedVenueAccount;
let market: VenueMarket;
let order: VenueOrder;
let usdc: VenueBalance;
beforeAll(async () => {
  venue = await recordedVenueAccount('frozen-2026-12-04-J-cex-spot-01', { afterWrites: 2 });
  market = venue.markets.find((m) => m.symbol === 'PURR-USDC')!;
  order = venue.orders[0] as VenueOrder;
  usdc = venue.balances.find((b) => b.asset === 'USDC')!;
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  reads.clear();
  priceLines.length = 0;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function show(hideBalances: boolean, node: ReactNode) {
  await act(async () => root.render(<DeskViewProvider value={{ hideBalances }}>{node}</DeskViewProvider>));
}
const q = (selector: string) => host.querySelector<HTMLElement>(selector);
const text = (selector: string) => q(selector)?.textContent ?? '';
/** Every attribute value in the part: a figure must not hide in a data- or aria- attribute either. */
const attributes = () => [...host.querySelectorAll('*')].flatMap((el) => [...el.attributes].map((a) => `${a.name}=${a.value}`));
const noFigure = (...figures: string[]) => {
  for (const figure of figures) {
    expect(host.textContent).not.toContain(figure);
    expect(attributes().filter((a) => a.includes(figure))).toEqual([]);
  }
};

describe('the venue tables: balances (with each sub-account’s), open orders and fills', () => {
  it('the balance table reads the desk’s privacy mode: each figure masked, the asset named', async () => {
    expect(usdc.free).toBe('38.6645');
    await show(true, <BalanceTable label="Balances" rows={venue.balances} />);
    for (const cell of ['free', 'used', 'total']) expect(text(`[data-asset="USDC"] [data-cell="${cell}"]`)).toBe(HIDDEN_MASK);
    expect(text('[data-asset="USDC"] th, [data-asset="USDC"] td')).toBe('USDC');
    noFigure('38.6645', '11.3355', '50');
  });
  it('with privacy off, the balance table shows the venue’s figures', async () => {
    await show(false, <BalanceTable label="Balances" rows={venue.balances} />);
    expect(text('[data-asset="USDC"] [data-cell="free"]')).toBe('38.6645');
    expect(text('[data-asset="USDC"] [data-cell="used"]')).toBe('11.3355');
    expect(text('[data-asset="USDC"] [data-cell="total"]')).toBe('50');
  });

  const ordersTable = () => (
    <OrdersTable orders={{ venueId: 'hyperliquid', asOf: ASOF, value: [order] }} test onCancel={() => {}} cancelled={[]} />
  );
  it('the open orders table masks each order’s price, amount, filled and lock', async () => {
    await show(true, ordersTable());
    for (const cell of ['price', 'amount', 'filled']) expect(text(`[data-cell="${cell}"]`)).toBe(HIDDEN_MASK);
    expect(text('[data-cell="locked"]')).toBe(`${HIDDEN_MASK} USDC`);
    expect(text('[data-testid="venue-open-orders"]')).toContain('PURR-USDC');
    noFigure('2.2671', '11.3355');
  });
  it('with privacy off, the open orders table shows the order as the venue reports it', async () => {
    await show(false, ordersTable());
    expect(text('[data-cell="price"]')).toBe('2.2671');
    expect(text('[data-cell="amount"]')).toBe('5');
    expect(text('[data-cell="locked"]')).toBe('11.3355 USDC');
  });

  // The order's first part filled: a fill of the recorded order, at its price.
  const fill = (): VenueFill => ({
    fillId: 'TEST-fill-1',
    venueClientOrderId: order.venueClientOrderId,
    symbol: order.symbol,
    side: order.side,
    price: order.price,
    amount: '2',
    role: 'maker',
    venueFee: '0.0017',
    builderFee: '0',
    feeAsset: 'PURR',
    realisedPnl: null,
    filledAt: ASOF,
  });
  const fillsTable = () => <FillsTable fills={{ venueId: 'hyperliquid', asOf: ASOF, value: [fill()] }} test symbol="PURR-USDC" withTotal />;
  it('the fills table masks each fill’s price, amount, total and fees', async () => {
    await show(true, fillsTable());
    for (const cell of ['price', 'amount', 'total', 'venue-fee', 'builder-fee', 'realised'])
      expect(text(`[data-cell="${cell}"]`)).toBe(HIDDEN_MASK);
    noFigure('2.2671', '4.5342', '0.0017');
  });
  it('with privacy off, the fills table shows each fill', async () => {
    await show(false, fillsTable());
    expect(text('[data-cell="price"]')).toBe('2.2671');
    expect(text('[data-cell="amount"]')).toBe('2');
    expect(text('[data-cell="total"]')).toBe('4.5342 USDC');
    expect(text('[data-cell="venue-fee"]')).toBe('0.0017');
  });
});

describe('the venue account panel and a withdrawal', () => {
  const panel = () => (
    <VenueAccountPanel
      status={STATUS}
      market={market}
      balances={{ venueId: 'hyperliquid', asOf: ASOF, value: venue.balances } satisfies AsOf<VenueBalance[]>}
      onDeposit={() => {}}
      onWithdraw={() => {}}
      onFlatten={() => {}}
      withdrawal={null}
    />
  );
  it('masks the free and used figures of the market’s assets', async () => {
    await show(true, panel());
    expect(text('[data-asset="USDC"] [data-cell="free"]')).toBe(`${HIDDEN_MASK} USDC`);
    expect(text('[data-asset="USDC"] [data-cell="used"]')).toBe(`${HIDDEN_MASK} USDC`);
    noFigure('38.6645', '11.3355');
  });
  it('with privacy off, shows them', async () => {
    await show(false, panel());
    expect(text('[data-asset="USDC"] [data-cell="free"]')).toBe('38.6645 USDC');
    expect(text('[data-asset="USDC"] [data-cell="used"]')).toBe('11.3355 USDC');
  });

  const withdrawal = () => (
    <WithdrawalLine
      withdrawal={{
        nonce: 'TEST-1',
        asset: 'USDC',
        amount: '12.5',
        destination: OWNER,
        status: 'done',
        fee: { known: true, value: '1' },
        networkFee: { known: false },
      }}
      asOf={ASOF}
    />
  );
  it('masks a withdrawal’s amount and fee', async () => {
    await show(true, withdrawal());
    expect(text('[data-testid="venue-withdrawal"]')).toContain(`${HIDDEN_MASK} USDC`);
    expect(text('[data-cell="fee"]')).toBe(HIDDEN_MASK);
    noFigure('12.5');
  });
  it('with privacy off, shows the withdrawal’s amount and fee', async () => {
    await show(false, withdrawal());
    expect(text('[data-testid="venue-withdrawal"]')).toContain('12.5 USDC');
    expect(text('[data-cell="fee"]')).toBe('1');
  });
});

describe('the ticket: a shortfall, what a sent order traded, and the move from perps', () => {
  function Short() {
    const words = useNotEnoughFree();
    return <p data-testid="short">{words({ asset: 'USDC', lock: '50', free: usdc.free })}</p>;
  }
  it('a shortfall names the order’s lock but masks what is free', async () => {
    await show(true, <Short />);
    expect(text('[data-testid="short"]')).toContain('50');
    expect(text('[data-testid="short"]')).toContain(HIDDEN_MASK);
    noFigure('38.6645');
  });
  it('with privacy off, a shortfall names what is free', async () => {
    await show(false, <Short />);
    expect(text('[data-testid="short"]')).toContain('38.6645');
  });

  const outcome = () => (
    <TicketOutcome
      result={{
        kind: 'outcome',
        outcome: {
          definite: true,
          accepted: true,
          venueRef: null,
          asOf: ASOF,
          order: { ...order, status: 'canceled', filled: '2', remaining: '0' },
        },
        reused: false,
        clientOrderId: order.venueClientOrderId,
        nonce: '1',
      }}
      sent={{
        kind: 'place_order',
        symbol: order.symbol,
        side: 'buy',
        type: 'limit',
        timeInForce: 'IOC',
        amount: '5',
        price: order.price,
        reduceOnly: false,
        clientOrderKey: 'TEST-key',
        builderFee: null,
      }}
      base="PURR"
      expireAt={null}
    />
  );
  it('an order that ended part filled masks what it traded', async () => {
    await show(true, outcome());
    expect(q('[data-testid="venue-ticket-outcome"]')?.dataset.outcome).toBe('partly-traded');
    expect(text('[data-testid="venue-ticket-outcome"]')).toContain(HIDDEN_MASK);
    noFigure('2 PURR');
  });
  it('with privacy off, it names what it traded', async () => {
    await show(false, outcome());
    expect(text('[data-testid="venue-ticket-outcome"]')).toContain('2 PURR');
  });

  // Spot as recorded holds 38.6645 USDC free; the perps account's USDC-PERP row is its perps balance.
  const offer = () => (
    <SpotShortOffer
      owner={OWNER}
      venueName="TEST venue"
      mode={{
        state: 'known',
        asOf: ASOF,
        read: {
          mode: 'standard',
          spot: [usdc],
          perps: venue.balances.filter((b) => b.asset === 'USDC-PERP').map((b) => ({ ...b, asset: 'USDC' })),
          actions: null,
        },
      }}
      lock="50"
      onLanded={() => {}}
    />
  );
  it('the move from perps masks spot’s free balance and the amount it needs', async () => {
    await show(true, offer());
    expect(q('[data-testid="spot-short"]')?.dataset.state).toBe('offer');
    expect(q('[data-testid="spot-short"]')?.hasAttribute('data-needed')).toBe(false);
    expect(text('[data-testid="spot-short-move"]')).toContain(HIDDEN_MASK);
    noFigure('38.6645', '11.3355');
  });
  it('with privacy off, the move names spot’s free balance and the amount it needs', async () => {
    await show(false, offer());
    expect(q('[data-testid="spot-short"]')?.dataset.needed).toBe('11.3355');
    expect(text('[data-testid="spot-short"]')).toContain('38.6645');
  });
});

describe('the DOM: one-click close, my orders on the ladder and in the queue', () => {
  const closeAll = vi.fn();
  const oneClick = () => (
    <OneClickBar
      market={flowMarketOf(market)}
      instant={{ state: { status: 'loading' }, on: false, turnOn: async () => 'unknown', turnOff: async () => 'unknown' }}
      zone="UTC"
      presets={[]}
      clickAmount=""
      onAmount={() => {}}
      free="7"
      bestBid="2.25"
      onCloseAll={closeAll}
    />
  );
  it('one-click close masks the free amount, and still sells the real amount', async () => {
    await show(true, oneClick());
    const button = q('[data-testid="of-close-all"]')!;
    expect(button.textContent).toContain(HIDDEN_MASK);
    expect(button.hasAttribute('data-amount')).toBe(false);
    await act(async () => button.click());
    expect(closeAll).toHaveBeenCalledWith('7', '2.25');
  });
  it('with privacy off, one-click close names the free amount', async () => {
    await show(false, oneClick());
    expect(q('[data-testid="of-close-all"]')?.dataset.amount).toBe('7');
    expect(text('[data-testid="of-close-all"]')).toMatch(/\b7 PURR\b/u);
  });

  const dom = () => {
    reads.set('venue-dom-book:', {
      venueId: 'hyperliquid',
      asOf: ASOF,
      value: { symbol: 'PURR-USDC', bids: [{ price: order.price, amount: '40' }], asks: [{ price: '2.2700', amount: '30' }] },
    });
    return (
      <VenueOrderFlow
        market={market}
        test
        openOrders={[order]}
        zone="UTC"
        setting={{ open: true, columns: 'single', stepTicks: 1, minAmount: '', units: 'base', accumulate: false }}
        onSetting={() => {}}
        onPick={() => {}}
        onClose={() => {}}
        instant={false}
        oneClick={null}
        cancelOne={async () => 'done'}
        onCancelled={() => {}}
      />
    );
  };
  it('the ladder masks my order’s size and marks no row as mine; the queue masks my order', async () => {
    await show(true, dom());
    const row = q(`[data-testid="of-ladder-row"][data-price="${order.price}"]`)!;
    expect(row.querySelector('[data-testid="of-mine"]')?.textContent).toContain(`+${HIDDEN_MASK}`);
    expect(row.hasAttribute('data-my-bid')).toBe(false);
    expect(row.dataset.highlight).not.toBe('mine');
    expect(text('[data-testid="of-queue-row"]')).toContain(HIDDEN_MASK);
    expect(text('[data-testid="of-queue-row"]')).not.toMatch(/\b5 PURR\b/u);
  });
  it('with privacy off, the ladder and the queue show my order', async () => {
    await show(false, dom());
    const row = q(`[data-testid="of-ladder-row"][data-price="${order.price}"]`)!;
    expect(row.dataset.myBid).toBe('5');
    expect(row.querySelector('[data-testid="of-mine"]')?.textContent).toContain('+5');
    expect(text('[data-testid="of-queue-row"]')).toMatch(/\b5 PURR\b/u);
  });
});

describe('the chart’s order lines', () => {
  const chart = () => (
    <VenueChartOrders
      host={null}
      market={market}
      venueName="TEST venue"
      owner={OWNER}
      openOrders={[order]}
      run={vi.fn()}
      resend={vi.fn()}
      onPlaced={() => {}}
      onChanged={() => {}}
    />
  );
  it('draws none of my orders’ lines with privacy on', async () => {
    await show(true, chart());
    expect(priceLines.at(-1)).toEqual([]);
  });
  it('with privacy off, draws my resting order’s line with its size', async () => {
    await show(false, chart());
    expect(priceLines.at(-1)?.map((l) => l.title)).toEqual(['Buy 5']);
  });
});

describe('my conditional orders', () => {
  // Our engine's record of a spot stop (svc-trade's, not a venue answer): sell 5 PURR at a 2.1 stop, limit 2.05.
  const stop = {
    id: 'TEST-stop',
    clientOrderId: 'spot-cond-TEST',
    kind: 'stop_limit',
    symbol: 'PURR-USDC',
    quantity: '5',
    status: 'armed',
    restsOn: 'engine',
    label: 'TEST engine',
    agentPermission: { agentAddress: OWNER },
    triggerSource: 'last',
    triggerPrice: '2.1',
    limitPrice: '2.05',
    takeProfitPrice: null,
    entryPrice: null,
    entryTif: null,
    closePrice: null,
    exitQuantity: null,
    expireAt: null,
    referencePrice: null,
    failure: null,
    cancelReason: null,
    createdAt: ASOF,
  } as const;
  const leg = {
    role: 'stop',
    side: 'sell',
    type: 'limit',
    price: '2.05',
    triggerPrice: '2.1',
    quantity: '5',
    restsOn: 'engine',
    signedBy: 'agent',
    status: 'waiting',
    orderKey: null,
    venueClientOrderId: null,
    filled: null,
    locked: '5',
    lockedAsset: 'PURR',
    linkedTo: null,
  } as const;
  const list = () => {
    reads.set('spot-orders:', { orders: [{ ...stop, side: leg.side, legs: [leg] }] });
    return <VenueConditionalOrders market={market} owner={OWNER} venueName="TEST venue" />;
  };
  it('masks each order’s size and trigger, and each leg’s figures', async () => {
    await show(true, list());
    const row = q('[data-client-order-id="spot-cond-TEST"]')!;
    expect(row.querySelector('[data-cell="size"]')?.textContent).toBe(HIDDEN_MASK);
    expect(row.querySelector('[data-cell="trigger"]')?.textContent).toBe(HIDDEN_MASK);
    expect(row.querySelector('[data-leg="stop"]')?.textContent).toContain(HIDDEN_MASK);
    for (const figure of ['2.1', '2.05', '5'])
      expect(row.querySelector('[data-leg="stop"]')?.textContent).not.toMatch(
        new RegExp(`(^|[^.\\d])${figure.replace('.', '\\.')}([^.\\d]|$)`, 'u'),
      );
  });
  it('with privacy off, shows each order’s size and trigger', async () => {
    await show(false, list());
    const row = q('[data-client-order-id="spot-cond-TEST"]')!;
    expect(row.querySelector('[data-cell="size"]')?.textContent).toBe('5');
    expect(row.querySelector('[data-cell="trigger"]')?.textContent).toBe('2.1');
    expect(row.querySelector('[data-leg="stop"]')?.textContent).toContain('2.05');
  });
});
