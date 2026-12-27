import { describe, expect, it, vi } from 'vitest';
import { hashTypedData } from 'viem';
import { createApiClient } from '../../shared/api';
import { keys, onStep, venueApi, walletTypedData } from './venue-api';
import { closeMarketPrice, closeWorstPrice } from './screen/futures/close-prices';
import { refuseReason } from '../protocol/wallet/eip1193';

const SIM_TYPED = {
  domain: { name: 'INTAFACED TEST venue simulator', version: '1', chainId: 84532 },
  types: {
    Action: [
      { name: 'venue', type: 'string' },
      { name: 'owner', type: 'string' },
      { name: 'subAccount', type: 'string' },
      { name: 'signer', type: 'string' },
      { name: 'signerRole', type: 'string' },
      { name: 'kind', type: 'string' },
      { name: 'payload', type: 'string' },
      { name: 'nonce', type: 'string' },
    ],
  },
  primaryType: 'Action',
  message: {
    venue: 'test-venue',
    owner: '0x00000000000000000000000000000000000000aa',
    subAccount: '',
    signer: '0x00000000000000000000000000000000000000aa',
    signerRole: 'owner',
    kind: 'place_order',
    payload: '{"amount":"0.1"}',
    nonce: '1',
  },
};
const OWNER = '0x00000000000000000000000000000000000000AA';

describe('venue client', () => {
  it('declares EIP712Domain so the wallet signs the digest the venue checks, and the sheet accepts it', () => {
    const asWallet = walletTypedData(SIM_TYPED);
    expect(asWallet.types.EIP712Domain).toEqual([
      { name: 'name', type: 'string' },
      { name: 'version', type: 'string' },
      { name: 'chainId', type: 'uint256' },
    ]);
    const venueDigest = hashTypedData(SIM_TYPED as Parameters<typeof hashTypedData>[0]);
    const walletDigest = hashTypedData(asWallet as Parameters<typeof hashTypedData>[0]);
    expect(walletDigest).toBe(venueDigest);
    expect(refuseReason({ kind: 'typedData', typedData: asWallet })).toBeNull();
  });

  it('makes business keys from the owner, market and the reviewed draft, never a random id, and the same draft gives the same key', () => {
    const a = keys.order(OWNER, 'BTC-USDC', 'abc1');
    expect(a).toBe('order:0x00000000000000000000000000000000000000aa:btc-usdc:abc1');
    expect(keys.order(OWNER, 'BTC-USDC', 'abc1')).toBe(a);
    expect(keys.cancel(a)).toBe(`cancel:${a}`);
    expect(`venue.withdraw:${keys.withdraw(OWNER, 'mhxyz1230')}`.length).toBeLessThanOrEqual(128);
    expect(a).toMatch(/^[a-z][a-z0-9-]*:.+$/);
  });

  it('checks tick and lot exactly', () => {
    expect(onStep('0.1', '0.0001')).toBe(true);
    expect(onStep('0.00015', '0.0001')).toBe(false);
    expect(onStep('0', '1')).toBe(false);
  });

  it('puts a close’s worst price the owner’s close tolerance from the mark, against the position, rounded toward the mark', () => {
    const position = {
      symbol: 'BTC-PERP',
      side: 'long' as const,
      size: '0.1',
      entryPrice: '60010',
      markPrice: '60000',
      unrealisedPnl: '-1',
      marginMode: 'isolated' as const,
      margin: '600',
      leverageBps: 100000,
      liquidationPrice: { known: false as const },
    };
    expect(closeWorstPrice(position, '1', 1000)).toBe('54000');
    expect(closeWorstPrice({ ...position, side: 'short' }, '1', 1000)).toBe('66000');
    expect(closeWorstPrice({ ...position, markPrice: '60000.7' }, '1', 1000)).toBe('54001');
    expect(closeWorstPrice({ ...position, side: 'short', markPrice: '60000.7' }, '1', 1000)).toBe('66000');
    expect(closeWorstPrice({ ...position, markPrice: '60000.7' }, '0', 1000)).toBe('54001');
  });

  it('a close’s worst price is one the venue takes: 5 significant figures, toward the mark', () => {
    const position = {
      symbol: 'BTC-PERP',
      side: 'long' as const,
      size: '0.001',
      entryPrice: '62400',
      markPrice: '62424',
      unrealisedPnl: '0',
      marginMode: 'cross' as const,
      margin: '6',
      leverageBps: 100000,
      liquidationPrice: { known: false as const },
    };
    expect(closeWorstPrice(position, '0.1', 500)).toBe('59303');
    expect(closeWorstPrice({ ...position, side: 'short' }, '0.1', 500)).toBe('65545');
  });

  it('bounds a market close by the owner’s close tolerance from the venue’s best price, else from the mark', () => {
    const position = {
      symbol: 'BTC-PERP',
      side: 'long' as const,
      size: '0.1',
      entryPrice: '60010',
      markPrice: '60000',
      unrealisedPnl: '-1',
      marginMode: 'isolated' as const,
      margin: '600',
      leverageBps: 100000,
      liquidationPrice: { known: false as const },
    };
    const best = { symbol: 'BTC-PERP', bid: '60000', ask: '60010' };
    const read = { value: best };
    expect(closeMarketPrice(position, '1', read, 1000)).toBe('54000');
    expect(closeMarketPrice({ ...position, side: 'short' }, '1', read, 1000)).toBe('66011');
    expect(closeMarketPrice(position, '1', { value: { ...best, bid: null } }, 1000)).toBe('54000');
    expect(closeMarketPrice(position, '1', null, 1000)).toBe('54000');
    expect(closeMarketPrice(position, '1', read, null)).toBe('60000');
  });

  // Catches: venue.submit() awaiting a cold walletReaderOf(api) -> GET /venue/status (up to 15s stall when svc-trade is down)
  // before returning an already-received submit outcome.
  it('submit() returns immediately without starting a cold /venue/status fetch when no wallet reader exists (project-state#5683)', async () => {
    const urls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      urls.push(url);
      if (url.endsWith('/venue/submit')) {
        return new Response(
          JSON.stringify({
            actionKey: 'order:cold-submit',
            outcome: { definite: true, accepted: true, venueRef: 'v1', order: null, asOf: '2026-12-25T10:19:00.000Z' },
            readBack: null,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      // If submit triggers a cold /venue/status read, stall until timeout (simulating OOM hang).
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason ?? new Error('aborted')), { once: true });
      });
    });
    const api = createApiClient({ fetch: fetchMock as typeof fetch, timeoutMs: 200 });
    const venue = venueApi(api);
    const result = await venue.submit('order:cold-submit', { digest: `0x${'ab'.repeat(32)}`, signature: '0xsig', signedBy: OWNER });
    expect(result.ok).toBe(true);
    expect(urls).toEqual(['/api/v1/venue/submit']);
  });

  describe('who reads the own account is known from the status the page asked for', () => {
    const AS_OF = '2026-12-27T10:00:00.000Z';
    const STATUS = { enabled: false };
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    /** A page on a device that never heard it before. Each status question is answered only when the test says so. */
    function page() {
      const asked: string[] = [];
      const says: (() => void)[] = [];
      const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = new URL(String(input), 'https://app.example').pathname.replace('/api/v1/venue', '');
        asked.push(path);
        if (path !== '/status') return json({ venueId: 'sim', value: [], asOf: AS_OF });
        return new Promise<Response>((answer, fail) => {
          says.push(() => answer(json(STATUS)));
          init?.signal?.addEventListener('abort', () => fail(new DOMException('gone', 'AbortError')), { once: true });
        });
      });
      return { asked, says, venue: venueApi(createApiClient({ fetch: fetch as typeof globalThis.fetch })) };
    }

    // Catches: the page asks for the status, and the own account waits for a second question about the same.
    it('asks once, and the positions follow that answer', async () => {
      const { asked, says, venue } = page();
      const status = venue.status();
      const positions = venue.positions(OWNER);
      await vi.waitFor(() => expect(says).toHaveLength(1));
      expect(asked).toEqual(['/status']);
      says[0]!();
      expect((await status).ok).toBe(true);
      expect((await positions).ok).toBe(true);
      expect(asked).toEqual(['/status', '/positions']);
    });

    // Catches: whoever asked for the status left the page, and the own account stays empty with them.
    it('asks again by itself when the first question was given up', async () => {
      const { asked, says, venue } = page();
      const left = new AbortController();
      const status = venue.status(left.signal);
      const positions = venue.positions(OWNER);
      await vi.waitFor(() => expect(says).toHaveLength(1));
      left.abort();
      expect((await status).ok).toBe(false);
      await vi.waitFor(() => expect(says).toHaveLength(2));
      says[1]!();
      expect((await positions).ok).toBe(true);
      expect(asked).toEqual(['/status', '/status', '/positions']);
    });
  });
});
