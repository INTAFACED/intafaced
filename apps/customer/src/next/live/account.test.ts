// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dec } from '../../data/decimal';
import type { VenueListedWithdrawal } from '../../features/protocol/venue-wallet/venue-account-api';
import type { VenueArrival, VenueFill, VenueFundingPayment } from '../../features/trade/venue-api';
import { venueApi } from '../../features/trade/venue-api';
import { reloadAllVenueReads, reloadVenueReads } from '../../features/trade/venue/shared-read';
import { createApiClient } from '../../shared/api';
import { VENUE_POLL_MS } from '../../features/trade/venue/poll';

const w = vi.hoisted(() => {
  let spotUsdc = '100';
  const calls: string[] = [];
  const fillCalls: string[] = [];
  const fundingCalls: string[] = [];
  let fillsRows: VenueFill[] = [];
  let fundingRows: VenueFundingPayment[] = [];
  let gate: Promise<void> | null = null;
  const watchers = new Set<() => void>();
  const changing = <T>(value: T) => ({
    read: () => value,
    watch: (tell: () => void) => (watchers.add(tell), () => void watchers.delete(tell)),
    set(next: T) {
      value = next;
      for (const tell of Array.from(watchers)) tell();
    },
  });
  const store = <T>(value: T) => ({ read: () => value, watch: () => () => {} });
  return {
    /** Every answer from now on waits for the function this gives back. What it says is what was known when it was asked. */
    hold: () => {
      let open: () => void = () => undefined;
      gate = new Promise<void>((go) => (open = go));
      return { letOthersPass: () => void (gate = null), open: () => ((gate = null), open()) };
    },
    setSpot: (next: string) => void (spotUsdc = next),
    setFills: (next: VenueFill[]) => void (fillsRows = [...next]),
    setFunding: (next: VenueFundingPayment[]) => void (fundingRows = [...next]),
    calls,
    fillCalls,
    fundingCalls,
    owner: store({ address: '0x00000000000000000000000000000000000000aa' as string | null, unknown: false }),
    userId: changing<string | null>('ann'),
    venue: changing<unknown>({
      accountMode: async (owner: string) => {
        calls.push(owner);
        return {
          ok: true as const,
          data: {
            value: {
              mode: 'standard' as const,
              spot: [{ asset: 'USDC', free: spotUsdc, locked: '0', total: spotUsdc }],
              perps: [],
              actions: null,
            },
            asOf: new Date().toISOString(),
          },
        };
      },
      fills: async (_owner: string, sinceIso: string) => {
        fillCalls.push(sinceIso);
        const sinceMs = Date.parse(sinceIso);
        const [known, held] = [fillsRows, gate];
        if (held) await held;
        return {
          ok: true as const,
          data: {
            value: known.filter((row) => Date.parse(row.filledAt) >= sinceMs),
            asOf: new Date().toISOString(),
          },
        };
      },
      fundingPayments: async (_owner: string, sinceIso: string) => {
        fundingCalls.push(sinceIso);
        const sinceMs = Date.parse(sinceIso);
        const [known, held] = [fundingRows, gate];
        if (held) await held;
        return {
          ok: true as const,
          data: {
            value: known.filter((row) => Date.parse(row.periodAt) >= sinceMs),
            asOf: new Date().toISOString(),
          },
        };
      },
      arrivals: async () => ({ ok: true as const, data: { value: [], asOf: new Date().toISOString() } }),
      departures: async () => ({ ok: true as const, data: { value: [], asOf: new Date().toISOString() } }),
      ownMoves: async () => ({ ok: true as const, data: { value: [], asOf: new Date().toISOString() } }),
    }),
  };
});

vi.mock('./services', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./services')>();
  return { ...actual, owner: w.owner, userId: w.userId, venue: w.venue };
});

import {
  eventsOf,
  funding,
  heldPositions,
  historyLeavesWithPerson,
  mode,
  readFills,
  resetFillsAndFunding,
  resetFundingHistory,
} from './account';
import { everyFundingKey, tradingReads } from './money/lists';
import { totalOf } from './moves/owned';
import { derive, has, type Answer } from './store';

const mockedVenue = w.venue.read();
const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  w.venue.set(mockedVenue);
  vi.useRealTimers();
});

const arrival = (over: Partial<VenueArrival> = {}): VenueArrival => ({
  arrivalId: 'a1',
  kind: 'deposit',
  asset: 'USDC',
  amount: '500',
  arrivedAt: '2026-12-25T00:00:00.000Z',
  ...over,
});

const withdrawal = (over: Partial<VenueListedWithdrawal> = {}): VenueListedWithdrawal => ({
  nonce: 'w1',
  asset: 'USDC',
  amount: '100',
  destination: null,
  status: 'done',
  fee: { known: false },
  networkFee: { known: false },
  askedAt: '2026-12-25T01:00:00.000Z',
  ...over,
});

describe('eventsOf', () => {
  // Catches: raw coin quantities like `0.05 ETH` emitted into USD `Event.amount` and rendered as `+$0.05` / `−$0.05` across screens; types and schemas allow any decimal string in `Event.amount`.
  it('emits null Event.amount for non-USD coin deposits and withdrawals while preserving the coin quantity in words', () => {
    const out = eventsOf(
      [
        arrival({ arrivalId: 'eth-dep', kind: 'deposit', asset: 'ETH', amount: '0.05', arrivedAt: '2026-12-25T03:00:00.000Z' }),
        arrival({ arrivalId: 'sol-in', kind: 'transfer_in', asset: 'SOL', amount: '2', arrivedAt: '2026-12-25T02:00:00.000Z' }),
      ],
      [withdrawal({ nonce: 'eth-out', asset: 'ETH', amount: '0.05', askedAt: '2026-12-25T04:00:00.000Z' })],
      [],
      [],
    );

    expect(out).toMatchObject([
      { id: 'withdrawal:eth-out', what: 'withdrawal', words: '0.05 ETH withdrawn', amount: null, state: 'done' },
      { id: 'eth-dep', what: 'deposit', words: '0.05 ETH deposited', amount: null, state: 'done' },
      { id: 'sol-in', what: 'transfer', words: '2 SOL received', amount: null, state: 'done' },
    ]);
  });

  // Catches: dropping USD `Event.amount` for dollar assets or failing to normalize futures collateral names like `USDC-PERP`; types allow `amount: null` for every event.
  it('keeps signed USD Event.amount for dollar deposits and withdrawals', () => {
    const out = eventsOf(
      [
        arrival({ arrivalId: 'usdc-dep', kind: 'deposit', asset: 'USDC', amount: '500', arrivedAt: '2026-12-25T02:00:00.000Z' }),
        arrival({ arrivalId: 'perp-dep', kind: 'deposit', asset: 'USDC-PERP', amount: '700', arrivedAt: '2026-12-25T03:00:00.000Z' }),
        arrival({ arrivalId: 'usdt-in', kind: 'transfer_in', asset: 'USDT', amount: '250', arrivedAt: '2026-12-25T01:00:00.000Z' }),
      ],
      [withdrawal({ nonce: 'usdc-out', asset: 'USDC', amount: '100', askedAt: '2026-12-25T04:00:00.000Z' })],
      [],
      [],
    );

    expect(out).toMatchObject([
      { id: 'withdrawal:usdc-out', what: 'withdrawal', words: 'USDC withdrawn', amount: '-100', state: 'done' },
      { id: 'perp-dep', what: 'deposit', words: 'USDC deposited', amount: '700', state: 'done' },
      { id: 'usdc-dep', what: 'deposit', words: 'USDC deposited', amount: '500', state: 'done' },
      { id: 'usdt-in', what: 'transfer', words: 'USDT received', amount: '250', state: 'done' },
    ]);
  });

  // Catches: a non-dollar fee on a later fill being subtracted from the whole order's dollar result.
  it('omits the effect of a mixed-fee order and keeps the dollar effect of a separate order', () => {
    const fill = {
      fillId: 'first',
      venueClientOrderId: 'mixed',
      symbol: 'BTC-PERP',
      side: 'sell',
      role: 'taker',
      amount: '1',
      price: '100',
      positionBefore: '2',
      realisedPnl: '5',
      venueFee: '0.5',
      builderFee: '0',
      feeAsset: 'USDC-PERP',
      filledAt: '2026-12-25T05:01:00.000Z',
    } as const;
    const out = eventsOf(
      [],
      [],
      [
        { ...fill, fillId: 'second', positionBefore: '1', feeAsset: 'HYPE', filledAt: '2026-12-25T05:02:00.000Z' },
        fill,
        { ...fill, fillId: 'other', venueClientOrderId: 'dollar', realisedPnl: '10', filledAt: '2026-12-25T05:00:00.000Z' },
      ],
      [],
    );

    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ id: 'first', what: 'trade', amount: '10' });
    expect(out[0]).not.toHaveProperty('effect');
    expect(out[1]).toMatchObject({ id: 'other', what: 'trade', amount: '10', effect: '9.5' });
  });
});

describe('shared account.mode cadence', () => {
  // Catches: slowing account.mode to 60s starving standard-account spot/perps balances in coin buy/sell/stop previews.
  it('refreshes standard-account spot balances on the default 2s cadence', async () => {
    vi.useFakeTimers();
    const watched = derive((get) => mode(get));
    const stop = watched.watch(() => undefined);
    await vi.advanceTimersByTimeAsync(10);

    const first = watched.read();
    expect(has(first)).toBe(true);
    if (!has(first)) throw new Error('expected mode');
    expect(totalOf([], first.value, 'USDC')).toBe(dec('100'));

    w.setSpot('250');
    await vi.advanceTimersByTimeAsync(VENUE_POLL_MS + 100);

    const next = watched.read();
    expect(has(next)).toBe(true);
    if (!has(next)) throw new Error('expected refreshed mode');
    expect(totalOf([], next.value, 'USDC')).toBe(dec('250'));
    expect(w.calls.length).toBeGreaterThanOrEqual(2);
    stop();
  });
});

const DAY_MS = 86_400_000;
const OWNER = '0x00000000000000000000000000000000000000aa';
const makeFill = (id: string, atMs: number): VenueFill => ({
  fillId: id,
  venueClientOrderId: null,
  symbol: 'BTC-PERP',
  side: 'buy',
  price: '95000',
  amount: '0.1',
  role: 'taker',
  venueFee: '1',
  builderFee: '0',
  feeAsset: 'USDC',
  realisedPnl: '5',
  filledAt: new Date(atMs).toISOString(),
});
const makeFund = (id: string, atMs: number): VenueFundingPayment => ({
  paymentId: id,
  symbol: 'BTC-PERP',
  side: 'long',
  size: '0.1',
  markPrice: '95000',
  rate: '0.0001',
  amount: '-0.5',
  asset: 'USDC',
  periodAt: new Date(atMs).toISOString(),
});

describe('incremental fills and funding through shared-read', () => {
  type Lists = {
    fills: Answer<VenueFill[]>;
    funding: Answer<VenueFundingPayment[]>;
    allFills: Answer<unknown>;
    allFunding: Answer<unknown>;
  };
  /** The four lists as a screen has them, and everything that was ever wrong with one of them while it watched. */
  function lists() {
    const store = derive((get): Lists => {
      const [allFills, allFunding] = tradingReads(get);
      return { fills: readFills(get), funding: funding(get), allFills: allFills!, allFunding: allFunding! };
    });
    const wrong: string[] = [];
    const stop = store.watch(() => {
      for (const [name, one] of Object.entries(store.read()))
        if (has(one) ? one.late : one.missing !== 'loading') wrong.push(`${name} ${JSON.stringify(one).slice(0, 80)}`);
    });
    stops.push(stop);
    const ids = () =>
      Object.fromEntries(
        Object.entries(store.read()).map(([name, one]) => [
          name,
          has(one)
            ? (one.value as (VenueFill | VenueFundingPayment)[]).map((row) => ('fillId' in row ? row.fillId : row.paymentId))
            : one.missing,
        ]),
      );
    return { stop, wrong, ids };
  }
  const everywhere = (fills: string[], paid: string[]) => ({ fills, funding: paid, allFills: fills, allFunding: paid });
  // an answer that is older than the last one about this wallet counts for nothing, so no test begins before the one ahead of it ended
  let clock = Date.now();
  const begin = () => {
    vi.useFakeTimers({ now: (clock += 3_600_000) });
    resetFillsAndFunding();
    w.fillCalls.length = 0;
    w.fundingCalls.length = 0;
  };

  /** Our trading service as the page's own client meets it, with the door that takes many reads at once. */
  function service() {
    const now = { account: 'acct-1', fills: [] as VenueFill[], funding: [] as VenueFundingPayment[] };
    const alone: string[] = [];
    const together: { readonly part: string; readonly status: number }[] = [];
    const answer = (address: string) => {
      const url = new URL(address, 'https://intafaced.test');
      const from = Date.parse(url.searchParams.get('since') ?? '');
      const value = url.pathname.endsWith('/fills')
        ? now.fills.filter((f) => Date.parse(f.filledAt) >= from)
        : url.pathname.endsWith('/funding-payments')
          ? now.funding.filter((p) => Date.parse(p.periodAt) >= from)
          : [];
      return { venueId: 'practice', value, asOf: new Date().toISOString(), account: now.account };
    };
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    const api = createApiClient({
      token: () => 'TEST-1',
      fetch: async (input) => {
        const url = new URL(String(input), 'https://intafaced.test');
        if (url.pathname !== '/api/v1/together') {
          if (!url.pathname.startsWith('/api/v1/venue/')) return new Response('{}', { status: 404 });
          if (url.pathname.endsWith('/status')) return new Response('{}', { status: 503 });
          alone.push(url.pathname);
          return json(answer(String(input)));
        }
        const known = new Map(url.searchParams.getAll('inm').map((one) => [Number(one.split(':')[0]), one.slice(one.indexOf(':') + 1)]));
        const answers = url.searchParams.getAll('ask').map((part, at) => {
          const body = answer(part);
          const { asOf, ...rest } = body;
          let hash = 7;
          for (const c of JSON.stringify(rest)) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
          const etag = `W/"${hash.toString(16).padStart(16, '0')}"`;
          const status = known.get(at) === etag ? 304 : 200;
          together.push({ part: new URL(part, 'https://intafaced.test').pathname, status });
          return status === 304 ? { status, etag, asOf } : { status, etag, body };
        });
        return json({ answers });
      },
    });
    w.venue.set(venueApi(api));
    return { now, alone, together };
  }

  // Catches: these polls going out one by one, each with its whole answer, because their request had a signal that nobody knew could wait.
  it('polls go out with the other reads of the page and come back unchanged, and the first read waits for nobody', async () => {
    begin();
    const ours = service();
    const now = Date.now();
    ours.now.fills = [makeFill('f-1', now - 120_000)];
    ours.now.funding = [makeFund('p-1', now - 120_000)];
    const page = lists();
    stops.push(derive((get) => heldPositions(get)).watch(() => undefined));
    await vi.advanceTimersByTimeAsync(5);
    expect(page.ids()).toEqual(everywhere(['f-1'], ['p-1']));
    const of = (path: string) => ours.together.filter(({ part }) => part === `/api/v1/venue/${path}`).map(({ status }) => status);
    expect([...of('fills'), ...of('funding-payments')]).toEqual([200, 200]);

    ours.alone.length = 0;
    await vi.advanceTimersByTimeAsync(62_000);
    expect(ours.alone.filter((path) => /fills|funding/.test(path))).toEqual([]);
    expect(of('fills').length).toBeGreaterThanOrEqual(29);
    expect(of('funding-payments').length).toBeGreaterThanOrEqual(4);
    // the first poll asks for the newest part only, and all the others get the same answer as that one
    expect(new Set(of('fills').slice(2))).toEqual(new Set([304]));
    expect(new Set(of('funding-payments').slice(2))).toEqual(new Set([304]));

    ours.now.fills = [...ours.now.fills, makeFill('f-2', Date.now())];
    await vi.advanceTimersByTimeAsync(2 * VENUE_POLL_MS);
    expect(page.ids().fills).toEqual(['f-1', 'f-2']);
    expect(page.wrong).toEqual([]);
  });

  // Catches: "Your trades at the exchange couldn't be read" at the moment a copy takes the place of the account before it.
  it('another account behind the same wallet brings its own rows, without a word about a failed read', async () => {
    begin();
    const ours = service();
    const now = Date.now();
    ours.now.fills = [makeFill('own', now - 120_000)];
    ours.now.funding = [makeFund('own-paid', now - 120_000)];
    const page = lists();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(page.ids()).toEqual(everywhere(['own'], ['own-paid']));

    Object.assign(ours.now, {
      account: 'acct-2',
      fills: [makeFill('copy', now - 9 * 60_000)],
      funding: [makeFund('copy-paid', now - 9 * 60_000)],
    });
    // a poll keeps to a beat that it shares with the others, so the next one can be up to one and a half of them away
    await vi.advanceTimersByTimeAsync(2 * VENUE_POLL_MS);
    expect(page.ids()).toEqual(everywhere(['copy'], ['copy-paid']));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(page.ids()).toEqual(everywhere(['copy'], ['copy-paid']));
    expect(page.wrong).toEqual([]);
  });

  // Catches: the week's funding failing for 15 seconds because older funding came in while it was being read (`grew` in `live/index.ts`).
  it('older funding that comes in while the week is being read costs that read nothing', async () => {
    begin();
    const now = Date.now();
    w.setFills([]);
    w.setFunding([makeFund('p-1', now - 120_000)]);
    const slow = w.hold();
    const page = lists();
    await vi.advanceTimersByTimeAsync(10);
    slow.letOthersPass();
    w.setFunding([makeFund('p-older', now - 60 * DAY_MS), makeFund('p-1', now - 120_000)]);
    resetFundingHistory(OWNER);
    reloadVenueReads(everyFundingKey(OWNER));
    await vi.advanceTimersByTimeAsync(10);
    expect(page.ids()).toMatchObject({ funding: ['p-1'], allFunding: ['p-older', 'p-1'] });
    slow.open();
    await vi.advanceTimersByTimeAsync(10);
    expect(page.ids()).toEqual({ ...everywhere([], ['p-1']), allFunding: ['p-older', 'p-1'] });
    expect(page.wrong).toEqual([]);
  });

  // Catches: a trade that is missing after the order was sent, because every read shared the request that was on its way before it.
  it('an order sent while the lists are being read is in them at once', async () => {
    begin();
    const now = Date.now();
    w.setFunding([]);
    w.setFills([makeFill('before', now - 5_000)]);
    const slow = w.hold();
    const page = lists();
    await vi.advanceTimersByTimeAsync(10);
    slow.letOthersPass();
    w.setFills([makeFill('before', now - 5_000), makeFill('ordered', now)]);
    reloadAllVenueReads();
    await vi.advanceTimersByTimeAsync(10);
    expect(page.ids()).toEqual(everywhere(['before', 'ordered'], []));
    slow.open();
    await vi.advanceTimersByTimeAsync(10);
    expect(page.ids()).toEqual(everywhere(['before', 'ordered'], []));
    expect(w.fillCalls).toHaveLength(2);
    expect(page.wrong).toEqual([]);
  });

  // Catches: funding that our engine writes hours later, under its own hour, and that stays away until the page is opened again.
  it('funding that was written late comes in with the next poll, and what is older than a day with the ten minutes', async () => {
    begin();
    const now = Date.now();
    w.setFills([]);
    w.setFunding([makeFund('p-1', now - 60_000)]);
    const page = lists();
    await vi.advanceTimersByTimeAsync(10);
    w.setFunding([makeFund('p-30h', now - 30 * 3_600_000), makeFund('p-3h', now - 3 * 3_600_000), makeFund('p-1', now - 60_000)]);
    await vi.advanceTimersByTimeAsync(16_000);
    expect(page.ids().funding).toEqual(['p-3h', 'p-1']);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(page.ids()).toEqual(everywhere([], ['p-30h', 'p-3h', 'p-1']));
    expect(w.fundingCalls.filter((from) => Date.parse(from) === 0)).toHaveLength(2);
  });

  // Catches: one person's trades that wait in the page for whoever signs in next.
  it('what was kept leaves with the person', async () => {
    begin();
    stops.push(historyLeavesWithPerson());
    w.setFills([makeFill('f-1', Date.now() - 5_000)]);
    const page = lists();
    await vi.advanceTimersByTimeAsync(10);
    page.stop();
    w.userId.set(null);
    w.userId.set('ann');
    w.fillCalls.length = 0;
    lists();
    await vi.advanceTimersByTimeAsync(10);
    expect(w.fillCalls).toEqual(['1970-01-01T00:00:00.000Z']);
  });

  // Catches: Home Cold Open firing 2x fills + 2x funding, 2s polls re-downloading full 7d history, or reloadAllVenueReads returning stale cache.
  it('coalesces cold-open all+recent reads, polls incrementally on 2s cadence, and refreshes immediately on reloadAllVenueReads', async () => {
    begin();

    const now = Date.now();
    const oldMs = now - 30 * DAY_MS;
    const recentMs = now - 120_000;
    w.setFills([makeFill('f-old', oldMs), makeFill('f-1', recentMs)]);
    w.setFunding([makeFund('p-old', oldMs), makeFund('p-1', recentMs)]);

    const watched = derive((get) => ({
      all: tradingReads(get),
      recentFills: readFills(get),
      recentFunding: funding(get),
    }));
    const stop = watched.watch(() => undefined);
    await vi.advanceTimersByTimeAsync(10);

    // Cold open coalesced into 1 fills call (BEGINNING) + 1 funding call (BEGINNING)
    expect(w.fillCalls).toEqual(['1970-01-01T00:00:00.000Z']);
    expect(w.fundingCalls).toEqual(['1970-01-01T00:00:00.000Z']);
    const first = watched.read();
    expect(has(first.all[0]!) && (first.all[0]!.value as VenueFill[]).map((f) => f.fillId)).toEqual(['f-old', 'f-1']);
    expect(has(first.recentFills) && first.recentFills.value.map((f) => f.fillId)).toEqual(['f-1']);
    expect(has(first.all[1]!) && (first.all[1]!.value as VenueFundingPayment[]).map((p) => p.paymentId)).toEqual(['p-old', 'p-1']);
    expect(has(first.recentFunding) && first.recentFunding.value.map((p) => p.paymentId)).toEqual(['p-1']);

    // 2s poll uses incremental watermark (~recentMs - 60s), NOT 7d ago, and merges a new fill
    const secondMs = Date.now() + 1_500;
    w.setFills([makeFill('f-old', oldMs), makeFill('f-1', recentMs), makeFill('f-2', secondMs)]);
    await vi.advanceTimersByTimeAsync(VENUE_POLL_MS + 100);

    expect(w.fillCalls).toHaveLength(2);
    expect(w.fillCalls[1]).toBe(new Date(Math.floor((recentMs - 60_000) / 1000) * 1000).toISOString());
    const afterPoll = watched.read();
    expect(has(afterPoll.recentFills) && afterPoll.recentFills.value.map((f) => f.fillId)).toEqual(['f-1', 'f-2']);

    // Order placed -> reloadAllVenueReads() coalesces allFills + readFills into 1 fresh incremental fetch immediately
    const thirdMs = Date.now() + 50;
    w.setFills([makeFill('f-old', oldMs), makeFill('f-1', recentMs), makeFill('f-2', secondMs), makeFill('f-3', thirdMs)]);
    reloadAllVenueReads();
    await vi.advanceTimersByTimeAsync(10);

    expect(w.fillCalls).toHaveLength(3);
    expect(w.fillCalls[2]).toBe(new Date(Math.floor((secondMs - 60_000) / 1000) * 1000).toISOString());
    const afterReload = watched.read();
    expect(has(afterReload.recentFills) && afterReload.recentFills.value.map((f) => f.fillId)).toEqual(['f-1', 'f-2', 'f-3']);
    expect(has(afterReload.all[0]!) && (afterReload.all[0]!.value as VenueFill[]).map((f) => f.fillId)).toEqual([
      'f-old',
      'f-1',
      'f-2',
      'f-3',
    ]);

    stop();
    resetFillsAndFunding();
  });
});
