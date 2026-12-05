// @vitest-environment happy-dom
// Flatten on the spot desk: the venue sells only whole steps, so 2.9979 PURR on a step of 1 PURR is a sell of 2
// and 0.9979 left. The review names the 0.9979 that stays unsold before the trader confirms, and every unit is accounted
// for: what is sold and what is left add up to the free balance exactly. Markets come from the venue's recorded answers.
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { venueStatusSchema, type VenueMarket } from '../../../features/trade/venue-api';
import type { VenueAccount } from '../../../features/trade/venue/VenueKit';
import type { TicketHandle } from './VenueSideForm';
import { flattenSplit } from './VenueAccountPanel';
import { parseAmount } from '../../../shared/money';
import { recordedVenueAccount, type RecordedVenueAccount } from '../../../shared/recorded-venue.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = '0x1111111111111111111111111111111111111111';
const { preview, venue } = vi.hoisted(() => {
  // TEST: the venue takes every order asked of it; its fees read as not known, and it carries no builder fee.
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
  return {
    preview,
    venue: new Proxy({} as Record<string, unknown>, {
      get: (_, name) => (name === 'preview' ? preview : name === 'then' ? undefined : down),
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
/** The recorded PURR spot pair as the venue lists it: a step of 1 PURR. */
let market: VenueMarket;
beforeAll(async () => {
  recorded = await recordedVenueAccount('J-cex-spot-01-hl-venue');
  market = recorded.markets.find((m) => m.symbol === 'PURR-USDC')!;
});

const handle = createRef<TicketHandle>();
let host: HTMLDivElement;
let root: Root;
const takeAll = preview.getMockImplementation()!;
beforeEach(() => {
  preview.mockClear();
  preview.mockImplementation(takeAll);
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
  over: { side?: 'buy' | 'sell'; type?: 'limit' | 'market'; worst?: string; bid?: string; sizeUnit?: 'base' | 'quote' } = {},
) {
  await act(async () =>
    root.render(
      <VenueSideForm
        side={over.side ?? 'buy'}
        type={over.type ?? 'limit'}
        tif="GTC"
        protectionBps="500"
        market={market}
        status={status}
        owner={OWNER}
        access="verified"
        account={ACCOUNT}
        worst={over.worst ?? null}
        bid={over.bid ?? null}
        ask={null}
        sizeUnit={over.sizeUnit ?? 'quote'}
        capSet
        run={() => Promise.reject(new Error('TEST: nothing is sent'))}
        onPlaced={() => undefined}
        waiting={false}
        settledKeys={[]}
        rates={null}
        handle={handle}
      />,
    ),
  );
}

const unsold = () => document.querySelector('[data-testid="venue-review-unsold"]');
const FREE = '2.9979';

describe('Flatten sells whole steps and names what stays unsold', () => {
  it('2.9979 PURR on the venue’s step of 1 PURR is 2 sold and 0.9979 left, and the two add up to the free balance', () => {
    expect(market.lotSize).toBe('1');
    const split = flattenSplit(FREE, market.lotSize);
    expect(split).toEqual({ sell: '2', left: '0.9979' });
    expect(parseAmount(split!.sell) + parseAmount(split!.left)).toBe(parseAmount(FREE));
    // A whole number of steps leaves nothing; under one step, there is nothing to flatten.
    expect(flattenSplit('3', market.lotSize)).toEqual({ sell: '3', left: '0' });
    expect(flattenSplit('0.9979', market.lotSize)).toBeNull();
  });

  it('the review of a Flatten of 2.9979 PURR sells 2 and says the 0.9979 left is unsold, before Confirm', async () => {
    await ticket({ side: 'sell', type: 'market' });
    const split = flattenSplit(FREE, market.lotSize)!;
    await act(async () => handle.current!.flatten(split.sell, '4', split.left));
    expect(preview.mock.calls.at(-1)![1]).toMatchObject({ side: 'sell', type: 'market', amount: '2' });
    await vi.waitFor(() => expect(document.querySelector('[data-line="amount"]')?.textContent).toBe('2 PURR'));
    expect(unsold()?.textContent).toBe(
      '0.9979 PURR stays unsold: it is under the venue’s step of 1 PURR, so this sell can’t include it. It stays in your venue account; this order doesn’t sell or move it.',
    );
  });

  it('a Flatten that sells every unit names nothing unsold', async () => {
    await ticket({ side: 'sell', type: 'market' });
    await act(async () => handle.current!.flatten('3', '4', '0'));
    await vi.waitFor(() => expect(document.querySelector('[data-line="amount"]')?.textContent).toBe('3 PURR'));
    expect(unsold()).toBeNull();
  });

  it('a review asked again because the venue’s numbers moved still names the 0.9979 unsold', async () => {
    await ticket({ side: 'sell', type: 'market' });
    await act(async () => handle.current!.flatten('2', '4', '0.9979'));
    await vi.waitFor(() => expect(unsold()).not.toBeNull());
    // TEST: from now on the venue answers with a different lock, so at Confirm the review is shown again, nothing sent.
    preview.mockImplementation(async (_owner: string, intent: { symbol: string; amount: string }) => ({
      ok: true,
      data: {
        asOf: '2026-12-04T00:00:01.000Z',
        value: {
          symbol: intent.symbol,
          kind: 'spot',
          lock: { amount: '2', asset: 'PURR' },
          role: 'taker',
          venueFee: { known: false },
          builderFee: { known: false },
          builderFeeBps: null,
        },
      },
    }));
    const confirm = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Confirm sell')!;
    await act(async () => confirm.click());
    await vi.waitFor(() => expect(document.querySelector('[data-testid="venue-review-moved"]')).not.toBeNull());
    expect(unsold()?.textContent).toMatch(/^0\.9979 PURR stays unsold/u);
  });
});
