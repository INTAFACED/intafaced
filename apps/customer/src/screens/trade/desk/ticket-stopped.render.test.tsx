// @vitest-environment happy-dom
// The spot ticket on a market that takes no new order: whatever is typed, the ticket names the market's state and who set
// it (J-cex-spot-02 #8), and the Buy key stays off.
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { venueStatusSchema, type VenueMarket } from '../../../features/trade/venue-api';
import type { VenueAccount } from '../../../features/trade/venue/VenueKit';
import type { TicketHandle } from './VenueSideForm';
import { recordedVenueAccount, type RecordedVenueAccount } from '../../../shared/recorded-venue.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = '0x1111111111111111111111111111111111111111';
const { preview, venue } = vi.hoisted(() => {
  // TEST: the venue takes every order asked of it; its fees read as not known.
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
/** The recorded BTC-USDC, as Hyperliquid's test network lists it: a lot of one whole coin. */
let base: VenueMarket;
let market: VenueMarket;
beforeAll(async () => {
  recorded = await recordedVenueAccount('J-cex-spot-01-hl-venue');
  base = recorded.markets.find((m) => m.symbol === 'BTC-USDC')!;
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
  over: { side?: 'buy' | 'sell'; type?: 'limit' | 'market'; worst?: string; bid?: string; ask?: string; sizeUnit?: 'base' | 'quote' } = {},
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
        ask={over.ask ?? null}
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
const field = (name: string) => host.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)!;
async function type(name: string, text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(name), text);
    field(name).dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const go = () => host.querySelector<HTMLButtonElement>('button[type="submit"]')!;

const reason = () => host.querySelector('#dk-reason-buy')!;
async function typedOrder() {
  await ticket({ sizeUnit: 'base' });
  await type('Price', '6000');
  await type('Amount', '1');
}

describe('J-cex-spot-02 #8', () => {
  it('past its delisting date on INTAFACED: refused in words naming the delisting, and the Buy key stays off', async () => {
    market = { ...base, status: 'trading', listing: { routing: 'show', delisted: true } };
    await typedOrder();
    expect(field('Amount').value).toBe('1');
    expect(go().disabled).toBe(true);
    expect(reason().querySelector('[data-testid="venue-ticket-stopped"]')?.getAttribute('data-stopped')).toBe('delisted_here');
    expect(reason().textContent).toBe('BTC-USDC is delisting on INTAFACED. New orders are refused; you can still cancel open ones.');
  });

  it('routing stopped by INTAFACED, or halted or delisted on the venue: each named, with who set it', async () => {
    const cases: [Partial<VenueMarket>, string][] = [
      [{ listing: { routing: 'stop' } }, 'INTAFACED stopped routing new orders to BTC-USDC. You can still cancel open ones.'],
      [{ status: 'halted' }, 'BTC-USDC is halted on TEST venue. New orders are refused; you can still cancel open ones.'],
      [{ status: 'delisted' }, 'BTC-USDC is delisted on TEST venue. New orders are refused; you can still cancel open ones.'],
    ];
    for (const [over, words] of cases) {
      market = { ...base, status: 'trading', listing: { routing: 'show', delisted: false }, ...over };
      await typedOrder();
      expect(go().disabled).toBe(true);
      expect(reason().textContent).toBe(words);
    }
  });

  it('once the venue refuses the typed order, its own words name the state, and the Buy key stays off', async () => {
    market = { ...base, status: 'halted', listing: { routing: 'show', delisted: false } };
    preview.mockImplementation(
      async () =>
        ({
          ok: false,
          reason: 'refused',
          code: 'trade.venue.market_halted',
          message: 'BTC-USDC is halted on TEST venue.',
        }) as never,
    );
    try {
      await typedOrder();
      // The venue's answer, once the ticket asks for its preview.
      await vi.waitFor(() => expect(reason().querySelector('[data-testid="venue-ticket-refused"]')).not.toBeNull());
      expect(go().disabled).toBe(true);
      expect(reason().querySelector('[data-testid="venue-ticket-stopped"]')).toBeNull();
      expect(reason().querySelector('[data-testid="venue-ticket-refused"]')?.textContent).toContain('BTC-USDC is halted on TEST venue.');
    } finally {
      preview.mockReset();
    }
  });

  it('an open market says none of it', async () => {
    market = { ...base, status: 'trading', listing: { routing: 'show', delisted: false } };
    await typedOrder();
    expect(reason().querySelector('[data-testid="venue-ticket-stopped"]')).toBeNull();
  });
});
