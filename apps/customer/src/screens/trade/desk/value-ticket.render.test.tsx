// @vitest-environment happy-dom
// The spot ticket with its size in dollars (the person's order default): the coin amount is worked out from the price the
// order pays, rounded down to the market's step, shown in the field and in the review; under the venue's smallest order the
// ticket says so and opens no review.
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

describe('the spot ticket sized in dollars', () => {
  it('starts on dollars: 20 at an ask of 60000 is 0.00033 in the field and in the review', async () => {
    await ticket();
    expect(field('Amount').readOnly).toBe(true);
    await type('Price', '60000');
    await type('Total', '20');
    expect(field('Amount').value).toBe('0.00033');
    await vi.waitFor(() => expect(go().disabled).toBe(false));
    await act(async () => go().click());
    expect(preview.mock.calls.at(-1)![1]).toMatchObject({ amount: '0.00033', price: '60000' });
    await vi.waitFor(() => expect(document.querySelector('[data-line="amount"]')?.textContent).toBe('0.00033 PURR'));
  });

  it('choosing USDC puts the cursor in Total, and the field that follows is a figure with no tab stop', async () => {
    await ticket({ sizeUnit: 'base' });
    const figure = (name: string) => field(name).closest('[data-figure]') !== null;
    expect([figure('Amount'), figure('Total')]).toEqual([false, true]);
    const usdc = [...host.querySelectorAll<HTMLButtonElement>('[data-testid="venue-unit"] button')].find((b) => b.textContent === 'USDC')!;
    await act(async () => usdc.click());
    expect(document.activeElement).toBe(field('Total'));
    expect(field('Total').readOnly).toBe(false);
    expect([figure('Amount'), figure('Total')]).toEqual([true, false]);
    expect(field('Amount').tabIndex).toBe(-1);
  });

  it('says what the order comes to after rounding: 15 at 4.6 in whole coins is 3, which is 13.8', async () => {
    const fine = market;
    market = { ...market, lotSize: '1' };
    try {
      await ticket();
      await type('Price', '4.6');
      await type('Total', '15');
      expect(field('Amount').value).toBe('3');
      const line = document.getElementById(field('Total').getAttribute('aria-describedby')!);
      expect(line?.textContent).toBe('3 PURR comes to 13.8 USDC, rounded down to the market’s step.');
    } finally {
      market = fine;
    }
  });

  it('0.5 is under the venue’s smallest order: the ticket names it and opens no review', async () => {
    await ticket();
    await type('Price', '60000');
    await type('Total', '0.5');
    expect(host.querySelector('[data-testid="venue-ticket-below-min"]')?.textContent).toBe(
      'Under the venue’s smallest order: 0.00017 PURR, which is 10.2 USDC at this price.',
    );
    expect(go().disabled).toBe(true);
    expect(preview).not.toHaveBeenCalled();
  });

  it('a market sell is sized at the best bid, a market buy at its worst price', async () => {
    await ticket({ side: 'sell', type: 'market', worst: '40000', bid: '50000' });
    await type('Total', '100');
    expect(field('Amount').value).toBe('0.002');
    await act(async () => root.render(null));
    await ticket({ side: 'buy', type: 'market', worst: '50000', bid: '40000' });
    await type('Spend', '100');
    expect(field('Amount').value).toBe('0.002');
  });

  it('a trading key sizes the dollars at its own price; with none typed, or too few, it opens no review and keeps the dollars', async () => {
    await ticket();
    await act(async () => handle.current!.key('limit', '60000', null));
    expect(field('Price').value).toBe('60000');
    expect(field('Amount').readOnly).toBe(true);
    await type('Total', '0.5');
    await act(async () => handle.current!.key('limit', '50000', null));
    expect(field('Total').value).toBe('0.5');
    expect(preview).not.toHaveBeenCalled();
    await type('Total', '20');
    await act(async () => handle.current!.key('limit', '40000', null));
    await vi.waitFor(() => expect(document.querySelector('[data-line="amount"]')?.textContent).toBe('0.0005 PURR'));
    expect(preview.mock.calls.at(-1)![1]).toMatchObject({ amount: '0.0005', price: '40000' });
  });

  it('a default read after the person started typing never moves their size', async () => {
    await ticket({ sizeUnit: 'base' });
    await type('Amount', '3');
    await ticket({ sizeUnit: 'quote' });
    expect(field('Amount').value).toBe('3');
    expect(field('Amount').readOnly).toBe(false);
  });
});

describe('a preview the venue was too busy to answer (#13525)', () => {
  it('fails the first preview, answers the second by itself, and the Buy key comes on with nothing edited', async () => {
    // TEST: the door's answer while the venue's rate limit holds reads (503 trade.venue.venue_down), once.
    preview.mockImplementationOnce(
      async () =>
        ({
          ok: false,
          reason: 'error',
          status: 503,
          code: 'trade.venue.venue_down',
          message: "info userFees not sent: the venue's rate limit holds reads for 8 s more",
        }) as never,
    );
    await ticket({ sizeUnit: 'base' });
    await type('Price', '4.7');
    await type('Amount', '3');
    await vi.waitFor(() => expect(host.textContent).toContain('8 s more'));
    expect(go().disabled).toBe(true);
    expect(preview).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(go().disabled).toBe(false), { timeout: 3_000 });
    expect(preview).toHaveBeenCalledTimes(2);
    expect(preview.mock.calls[1]![1]).toEqual(preview.mock.calls[0]![1]);
    expect(host.textContent).not.toContain('8 s more');
    expect(field('Amount').value).toBe('3');
    expect(field('Price').value).toBe('4.7');
  });

  it('a refusal of the order itself is not asked again', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      preview.mockImplementationOnce(
        async () =>
          ({
            ok: false,
            reason: 'error',
            status: 422,
            code: 'trade.venue.insufficient',
            message: 'TEST not enough free',
          }) as never,
      );
      await ticket({ sizeUnit: 'base' });
      await type('Price', '4.7');
      await type('Amount', '3');
      await act(async () => vi.advanceTimersByTimeAsync(60_000));
      expect(host.textContent).toContain('TEST not enough free');
      expect(preview).toHaveBeenCalledTimes(1);
      expect(go().disabled).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
