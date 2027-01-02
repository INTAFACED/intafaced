import { describe, expect, it, vi } from 'vitest';
import { hashTypedData } from 'viem';
import { createApiClient } from '../../shared/api';
import { keys, onStep, venueApi, walletTypedData } from './venue-api';
import { marketHalves } from './venue/market-halves.testkit';
import { recordedVenueAccount } from '../../shared/recorded-venue.testkit';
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
  // Catches: a price put on another market's rules, or a page that lost its list because the service is older or began anew (#19383). Each
  // half is right by its own schema, so nothing else notices.
  it('makes the market list out of its two halves only where they belong together, and asks for the whole list otherwise', async () => {
    const { markets } = await recordedVenueAccount('J-derivatives-03-hl-venue');
    const list = { venueId: 'sim', asOf: '2026-12-27T00:00:00.000Z', value: markets };
    const halves = marketHalves(list);
    const [first] = markets;
    const mark = { known: true, value: '7.000000000000000001' } as const;
    const moved = {
      ...halves['/venue/market-figures'],
      value: { 'mark.value': { skip: [0], values: [mark.value] } },
      version: 'TEST.1',
      since: 'TEST.0',
    };
    let bodies: Record<string, object> = halves;
    const asked: string[] = [];
    const api = createApiClient({
      token: () => 'token',
      fetch: async (input) => {
        const at = new URL(String(input), 'https://here.test');
        const answer = (part: string) => {
          asked.push(part.replace('/api/v1/venue', ''));
          const body = bodies[new URL(part, at).pathname.replace('/api/v1', '')];
          return body ? { status: 200, body } : { status: 404, body: { message: 'Route not found' } };
        };
        if (at.pathname === '/api/v1/together') return Response.json({ answers: at.searchParams.getAll('ask').map(answer) });
        const { status, body } = answer(at.pathname);
        return Response.json(body, { status });
      },
    });
    const read = async () => {
      asked.length = 0;
      return { answer: await venueApi(api).markets(), asked: [...asked] };
    };
    const whole = { ok: true, data: list };
    const same = await read();
    expect(JSON.stringify(same.answer)).toBe(JSON.stringify({ ok: true, data: { venueId: 'sim', value: markets, asOf: list.asOf } }));

    bodies = { ...halves, '/venue/market-figures': moved };
    const next = await read();
    expect(next.asked).toEqual(['/market-rules', '/market-figures?since=TEST.0']);
    expect(next.answer).toEqual({ ok: true, data: { ...list, value: [{ ...first, mark }, ...markets.slice(1)] } });

    // The head script already asked for the whole list: nothing is downloaded twice.
    vi.stubGlobal('__ifcAhead', {
      who: Promise.resolve('token'),
      at: performance.now(),
      of: { '/api/v1/venue/markets': Promise.resolve(list) },
    });
    const opening = createApiClient({ token: () => 'token', fetch: () => Promise.reject(new Error('asked again')) });
    expect(await venueApi(opening).markets()).toEqual(whole);
    vi.unstubAllGlobals();

    // It follows on a version this page doesn't hold; it names other markets; the service has no halves yet.
    const others = marketHalves({ ...list, value: [...markets.slice(1), first!] });
    for (const wrong of [moved, others['/venue/market-figures'], undefined]) {
      bodies = {
        '/venue/markets': list,
        '/venue/market-rules': halves['/venue/market-rules'],
        ...(wrong && { '/venue/market-figures': wrong }),
      };
      const { answer, asked: at } = await read();
      expect(at.at(-1)).toBe('/markets');
      expect(answer).toEqual(whole);
    }

    // A trading halt between the two reads: the rules still say "show", the price is from after the halt.
    const listed = (routing: 'show' | 'stop', now = first!.mark) => ({
      ...list,
      value: [{ ...first!, mark: now, listing: { routing } }, ...markets.slice(1)],
    });
    const halted = listed('stop', mark);
    bodies = {
      '/venue/markets': halted,
      '/venue/market-rules': marketHalves(listed('show'))['/venue/market-rules'],
      '/venue/market-figures': marketHalves(halted)['/venue/market-figures'],
    };
    expect((await read()).answer).toEqual({ ok: true, data: halted });
  });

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
});

// Catches: a page that opens asks how the exchange is read, and then a second time before it reads the own account, which waited for both.
it('reads the own account by the answer that is on its way already', async () => {
  const urls: string[] = [];
  let answer!: (one: Response) => void;
  const api = createApiClient({
    fetch: async (url) => {
      urls.push(String(url).replace(/\?.*/, ''));
      return String(url).endsWith('/venue/status') ? new Promise((go) => (answer = go)) : Response.json({}, { status: 503 });
    },
  });
  const venue = venueApi(api);
  const [status, positions] = [venue.status(), venue.positions(OWNER)];
  await vi.waitFor(() => expect(urls).toEqual(['/api/v1/venue/status']));
  answer(Response.json({}, { status: 503 }));
  await Promise.all([status, positions]);
  expect(urls).toEqual(['/api/v1/venue/status', '/api/v1/venue/positions']);
});

// Catches: an hour of funding that was taken and isn't told yet, lost on the way, so that the list reads as if nothing had been paid.
it.each([
  ['the first hour that waits for its rate', '2026-12-31T11:00:00.000Z', { pendingFrom: '2026-12-31T11:00:00.000Z' }],
  ['nothing once the list is whole', '2026-12-31T11:04:10.000Z', {}],
  ['nothing of an exchange that doesn’t say', null, {}],
])('the funding list tells %s', async (_what, reportedAt, more) => {
  const body = { venueId: 'v', value: [], asOf: '2026-12-31T11:04:10.000Z', reportedAt };
  const api = createApiClient({ fetch: async () => Response.json(body) });
  const read = await venueApi(api).fundingPayments(OWNER, '2026-12-24T00:00:00.000Z');
  expect(read).toMatchObject({ ok: true });
  if (read.ok) expect(read.data).toEqual({ venueId: 'v', value: [], asOf: body.asOf, ...more });
});
