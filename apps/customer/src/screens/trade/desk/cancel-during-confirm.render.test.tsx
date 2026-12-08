// @vitest-environment happy-dom
// Spot review: Cancel pressed while Confirm asks the venue again stops the order; nothing is signed or sent. TEST figures.
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { venueStatusSchema, type VenueMarket } from '../../../features/trade/venue-api';
import type { VenueAccount } from '../../../features/trade/venue/VenueKit';
import type { TicketHandle } from './VenueSideForm';
import { recordedVenueAccount, type RecordedVenueAccount } from '../../../shared/recorded-venue.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = '0x1111111111111111111111111111111111111111';
const { preview, createSpotOrder, cancelSpotOrder, venue } = vi.hoisted(() => {
  // TEST: the venue takes every order asked of it; its fees read as not known; a buy carries no builder fee.
  const preview = vi.fn(async (_owner: string, intent: { symbol: string; amount: string }) => ({
    ok: true,
    data: {
      asOf: '2026-12-04T00:00:00.000Z',
      value: {
        symbol: intent.symbol,
        kind: 'spot',
        lock: { amount: '1', asset: 'USDC' },
        role: 'taker',
        venueFee: { known: false },
        builderFee: { known: false },
        builderFeeBps: null,
      },
    },
  }));
  const down = async () => ({ ok: false, reason: 'unreachable', code: 'trade.venue.venue_down', message: 'TEST down' });
  const createSpotOrder = vi.fn(down);
  const cancelSpotOrder = vi.fn(down);
  const doors: Record<string, unknown> = { preview, createSpotOrder, cancelSpotOrder };
  return {
    preview,
    createSpotOrder,
    cancelSpotOrder,
    venue: new Proxy({} as Record<string, unknown>, {
      get: (_, name) => (typeof name === 'string' && name in doors ? doors[name] : name === 'then' ? undefined : down),
    }),
  };
});
vi.mock('../../../features/trade/venue/VenueKit', async (original) => ({
  ...(await original<typeof import('../../../features/trade/venue/VenueKit')>()),
  useOwner: () => OWNER,
  useVenueApi: () => venue,
}));
vi.mock('../../../features/trade/venue/venue-words', async (original) => ({
  ...(await original<typeof import('../../../features/trade/venue/venue-words')>()),
  useVenueApi: () => venue,
}));
vi.mock('../../../features/session/session', () => ({ useSession: () => ({ userId: null, api: {} }) }));
vi.mock('../../../features/trade/venue/shared-read', async (original) => ({
  ...(await original<typeof import('../../../features/trade/venue/shared-read')>()),
  useVenueRead: () => ({ data: null, failure: null, reload: () => undefined }),
}));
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
vi.mock('../../../data/hooks', () => ({ useDataEnv: () => ({ poller: { recordExternalRequest: () => undefined } }) }));

const { VenueSideForm } = await import('./VenueSideForm');

const STATUS = venueStatusSchema.parse({
  enabled: true,
  available: true,
  venue: { id: 'test-hl', displayName: 'TEST venue', proofLevel: 'partner-sandbox' },
  test: true,
  chainId: 421614,
  deposit: null,
  builder: null,
  cancelsPerAction: 1,
  tradesSignedBy: 'owner_wallet',
});
if (!STATUS.enabled || !STATUS.available) throw new Error('the TEST status is an enabled venue');
const status = STATUS;

const polled = { data: null, failure: null, reload: () => undefined } as const;
const ACCOUNT: VenueAccount = {
  balances: polled,
  openOrders: polled,
  fills: polled,
  positions: polled,
  approval: polled,
  reload: () => undefined,
};

let recorded: RecordedVenueAccount;
/** The recorded spot pair, with a step fine enough to show the rounding. */
let market: VenueMarket;
beforeAll(async () => {
  recorded = await recordedVenueAccount('J-cex-spot-01-hl-venue');
  market = { ...recorded.markets.find((m) => m.symbol === 'PURR-USDC')!, lotSize: '0.00001', tickSize: '0.01', minOrderNotional: '10' };
});

const handle = createRef<TicketHandle>();
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  preview.mockClear();
  sessionStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function ticket(
  over: {
    side?: 'buy' | 'sell';
    type?: 'limit' | 'market';
    tif?: 'GTC' | 'GTD';
    expireAt?: string;
    worst?: string;
    bid?: string;
    ask?: string;
    sizeUnit?: 'base' | 'quote';
  } = {},
) {
  await act(async () =>
    root.render(
      <VenueSideForm
        side={over.side ?? 'buy'}
        type={over.type ?? 'limit'}
        tif={over.tif ?? 'GTC'}
        expireAt={over.expireAt ?? null}
        protectionBps="500"
        market={market}
        status={status}
        owner={OWNER}
        access="verified"
        account={ACCOUNT}
        worst={over.worst ?? null}
        bid={over.bid ?? null}
        ask={over.ask ?? null}
        sizeUnit={over.sizeUnit ?? 'base'}
        capSet
        run={run}
        onPlaced={() => undefined}
        waiting={false}
        settledKeys={[]}
        rates={null}
        handle={handle}
      />,
    ),
  );
}
const field = (name: string) => host.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)!;
async function type(name: string, text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(name), text);
    field(name).dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const go = () => host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === text);
const run = vi.fn(async () => ({ kind: 'placed' }) as never);

describe('the review is cancelled while Confirm asks the venue again', () => {
  it('sends nothing once the trader pressed Cancel', async () => {
    run.mockClear();
    await ticket();
    await type('Price', '60000');
    await type('Amount', '0.001');
    await vi.waitFor(() => expect(go().disabled).toBe(false));
    await act(async () => go().click());
    await vi.waitFor(() => expect(button('Confirm buy')).toBeDefined());

    // The venue is slow to answer Confirm's fresh preview.
    const real = preview.getMockImplementation()!;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    preview.mockImplementationOnce(async (o, i) => {
      await gate;
      return real(o, i);
    });
    await act(async () => button('Confirm buy')!.click());
    // The trader gives up: Cancel closes the review.
    await act(async () => button('Cancel')!.click());
    expect(button('Confirm buy')).toBeUndefined();
    // The held preview now answers with unchanged numbers.
    await act(async () => {
      release();
      await gate;
    });
    // Every step Confirm would take after the preview (signing, then the send) runs on promises: let them all settle.
    for (let turn = 0; turn < 10; turn += 1) await act(async () => undefined);
    expect(run).not.toHaveBeenCalled();
  });

  it('withdraws a good-till-date order our engine took while Cancel was pressed, so it is not left listed', async () => {
    run.mockClear();
    cancelSpotOrder.mockClear();
    await ticket({ tif: 'GTD', expireAt: '2099-01-01T00:00:00.000Z' });
    await type('Price', '60000');
    await type('Amount', '0.001');
    await vi.waitFor(() => expect(go().disabled).toBe(false));
    await act(async () => go().click());
    await vi.waitFor(() => expect(button('Confirm buy')).toBeDefined());

    // Our engine is slow to answer: it takes the order only after the trader pressed Cancel.
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    createSpotOrder.mockImplementationOnce(async () => {
      await gate;
      return { ok: true, data: { restsOn: 'engine', conditional: { id: 'TEST-gtd-1' }, reused: false, entry: null } } as never;
    });
    await act(async () => button('Confirm buy')!.click());
    await vi.waitFor(() => expect(createSpotOrder).toHaveBeenCalledTimes(1));
    await act(async () => button('Cancel')!.click());
    await act(async () => {
      release();
      await gate;
    });
    for (let turn = 0; turn < 10; turn += 1) await act(async () => undefined);
    expect(cancelSpotOrder).toHaveBeenCalledWith('TEST-gtd-1');
    expect(run).not.toHaveBeenCalled();
  });

  it('says so when the good-till-date order cannot be withdrawn after Cancel', async () => {
    run.mockClear();
    cancelSpotOrder.mockClear();
    createSpotOrder.mockClear();
    await ticket({ tif: 'GTD', expireAt: '2099-01-01T00:00:00.000Z' });
    await type('Price', '60000');
    await type('Amount', '0.001');
    await vi.waitFor(() => expect(go().disabled).toBe(false));
    await act(async () => go().click());
    await vi.waitFor(() => expect(button('Confirm buy')).toBeDefined());

    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    createSpotOrder.mockImplementationOnce(async () => {
      await gate;
      return { ok: true, data: { restsOn: 'engine', conditional: { id: 'TEST-gtd-2' }, reused: false, entry: null } } as never;
    });
    await act(async () => button('Confirm buy')!.click());
    await vi.waitFor(() => expect(createSpotOrder).toHaveBeenCalledTimes(1));
    await act(async () => button('Cancel')!.click());
    await act(async () => {
      release();
      await gate;
    });
    for (let turn = 0; turn < 10; turn += 1) await act(async () => undefined);
    expect(cancelSpotOrder).toHaveBeenCalledWith('TEST-gtd-2');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('TEST down');
    expect(run).not.toHaveBeenCalled();
  });
});
