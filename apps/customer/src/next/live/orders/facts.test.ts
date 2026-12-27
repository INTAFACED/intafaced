import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { venueApi } from '../../../features/trade/venue-api';
import type { VenueUp } from '../../../features/trade/plain';
import { createApiClient } from '../../../shared/api';
import { marketHalves } from '../../../features/trade/venue/market-halves.testkit';
import { recordedVenueAccount } from '../../../shared/recorded-venue.testkit';
import { inCompany } from '../../../shared/together';
import { readFacts } from './facts';

const OWNER = '0x00000000000000000000000000000000000000f1';
const status: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'sim', displayName: 'sim', proofLevel: 'simulator' },
  test: true,
  chainId: null,
  builder: { address: OWNER, feeBps: '1' },
};

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

// Catches a ticket polling each figure separately, or a press waiting for the 30 ms polling window.
it('polls together and splits a press into figures and review checks without advancing timers', async () => {
  const batches: string[][] = [];
  const loss: unknown[] = [];
  const api = createApiClient({
    token: () => 'token',
    fetch: async (input) => {
      const url = new URL(String(input), 'https://here.test');
      const asks = url.searchParams.getAll('ask').map((part) => {
        const request = new URL(part, url);
        if (request.pathname.endsWith('/dailyLoss.get')) loss.push(JSON.parse(request.searchParams.get('input') ?? 'null'));
        return request.pathname;
      });
      batches.push(asks.length ? asks : [url.pathname]);
      const answers = asks.map((path) =>
        path === '/api/v1/venue/status' ? { status: 200, body: status } : { status: 503, body: { code: 'x', message: 'away' } },
      );
      return Response.json({ answers });
    },
  });
  const source = { venue: venueApi(api), api, status, owner: OWNER, rates: Promise.resolve(null) };
  const asked = async (signal?: AbortSignal) => {
    const reading = readFacts(source, 'BTC-PERP', undefined, signal);
    if (signal) await vi.advanceTimersByTimeAsync(30);
    expect((await reading).ok).toBe(false);
    return batches.splice(0);
  };
  const review = [
    '/api/trade/trpc/entryExits.list',
    '/api/v1/venue/protection-agent',
    '/api/v1/venue/builder-fee-approval',
    '/api/trade/trpc/dailyLoss.get',
    '/api/trade/trpc/coolDown.get',
  ];
  const best = '/api/v1/venue/best-prices';
  const list = ['/api/v1/venue/market-rules', '/api/v1/venue/market-figures'];
  const account = ['/api/v1/venue/positions', '/api/v1/venue/orders/open', '/api/v1/venue/account-summary', '/api/v1/venue/leverage'];
  // On a cold start the account reads first need to learn who reads the wallet.
  // The list of all markets goes by itself, so that no price and nothing of the account waits until all of it is read.
  expect(await asked()).toEqual([review, [best, '/api/v1/venue/status'], list, account]);
  expect(await asked()).toEqual([review, [best, ...account], list]);
  expect(await asked(inCompany())).toEqual([[...review, ...list, best, ...account]]);
  // A ticket must not request an entire day of trades on every poll when there is no loss limit.
  expect(loss).toHaveLength(3);
  for (const input of loss) expect(input).toEqual({ owner: OWNER, terms: true });
});

// Catches a price or an account figure waiting for the permission or the daily loss in the same response.
it('shows ticket figures while the protection agent and daily loss are still being read', async () => {
  const { markets } = await recordedVenueAccount('J-derivatives-03-hl-venue');
  const symbol = 'BTC-PERP';
  const asOf = new Date().toISOString();
  const read = (value: unknown) => ({ venueId: 'sim', asOf, value });
  const rule = { owner: OWNER, venue: { id: 'sim', name: 'sim', test: true }, active: null, pending: null };
  const bodies: Record<string, unknown> = {
    '/venue/status': status,
    ...marketHalves({ ...read(null), value: markets.filter((market) => market.symbol === symbol) }),
    '/venue/best-prices': { ...read({ symbol, bid: '60000', ask: '60001' }), slippageCapBps: { known: false } },
    '/venue/positions': read([]),
    '/venue/orders/open': read([]),
    '/venue/account-summary': read({
      asset: 'USDC',
      equity: '100',
      free: '100',
      usedMargin: '0',
      maintenanceMargin: '0',
      marginRatio: { known: false },
    }),
    '/venue/leverage': read(null),
    '/venue/builder-fee-approval': read('1'),
    '/venue/protection-agent': { agentAddress: OWNER, agentName: 'protections', approved: false, validUntil: null },
    '/trpc/entryExits.list': { result: { data: { exits: [] } } },
    '/trpc/dailyLoss.get': { result: { data: { ...rule, asset: null, today: null } } },
    '/trpc/coolDown.get': { result: { data: { ...rule, cooling: null } } },
  };
  const delayed: string[] = [];
  let release!: () => void;
  const slow = new Promise<void>((resolve) => {
    release = resolve;
  });
  setTimeout(release, 300);
  const api = createApiClient({
    token: () => 'token',
    fetch: async (input) => {
      const url = new URL(String(input), 'https://here.test');
      const answer = async (part: string) => {
        const path = new URL(part, url).pathname.replace(/^\/api\/(v1|trade)/, '');
        if (path === '/venue/protection-agent' || path === '/trpc/dailyLoss.get') {
          delayed.push(path);
          await slow;
        }
        return path in bodies ? { status: 200, body: bodies[path] } : { status: 503, body: { code: 'x', message: 'away' } };
      };
      if (url.pathname === '/api/v1/together')
        return Response.json({ answers: await Promise.all(url.searchParams.getAll('ask').map(answer)) });
      const { status, body } = await answer(url.href);
      return Response.json(body, { status });
    },
  });
  const early = vi.fn();
  const done = vi.fn();
  const reading = readFacts({ venue: venueApi(api), api, status, owner: OWNER, rates: Promise.resolve(null) }, symbol, early).then(done);
  await vi.advanceTimersByTimeAsync(0);
  expect(delayed.sort()).toEqual(['/trpc/dailyLoss.get', '/venue/protection-agent']);
  expect(early).toHaveBeenCalledWith(
    expect.objectContaining({
      partial: true,
      best: expect.objectContaining({ bid: '60000' }),
      summary: expect.objectContaining({ free: '100' }),
    }),
  );
  await vi.advanceTimersByTimeAsync(299);
  expect(done).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  await reading;
  expect(done).toHaveBeenCalledWith({ ok: true, facts: expect.objectContaining({ stopsAllowed: false, feeAllowed: true, owed: [] }) });
});
