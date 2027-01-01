/** Our services as an open desk asks them, which can go away and come back. TEST figures, of nobody. */
import { vi } from 'vitest';
import type { Session } from '../../features/session/plain';

const ANN = '11111111-1111-4111-8111-111111111111';
const WALLET = `0x${'c'.repeat(40)}`;
export const session = (accessToken = 'TEST', expiresAt = '2099-01-01T00:00:00.000Z') =>
  ({ userId: ANN, accessToken, expiresAt }) as Session;

/** How a service is away: nobody takes the call, the door in front says so, or it takes the call and never answers. */
export type Away = 'refused' | 'door' | 'silent';
export type Part = 'trade' | 'protocol' | 'bank' | 'identity';
const ALL: readonly Part[] = ['trade', 'protocol', 'bank', 'identity'];
type Said = { readonly status: number; readonly body: unknown };

const NONE = { last: null, high: null, low: null, baseVolume: null, quoteVolume: null, bid: null, ask: null, spread: null };
const MARKET = 'AAA-PERP';

export function services() {
  const away = new Map<Part, Away>();
  /** So long they think about every answer: a machine that has too much to do. */
  const busy = { ms: 0 };
  const thinking = new Set<{ readonly due: number; readonly go: () => void }>();
  /** Lets the calls go whose time has come by the test's own clock. */
  const thought = () => {
    for (const one of thinking) {
      if (one.due > Date.now()) continue;
      thinking.delete(one);
      one.go();
    }
  };
  /** When each call went out, one entry for a batch. */
  const sent: number[] = [];
  const asked: { readonly at: number; readonly path: string }[] = [];
  /** What the exchange says now. */
  const now = {
    equity: '1000',
    size: '1',
    orders: ['a'],
    mark: '100',
    spending: '50',
    safe: 1,
    available: true,
    practice: true,
    overTime: '0.4',
  };
  const sockets = new Set<FakeSocket>();
  /** The only sign-in that counts. Null: any. */
  let good: string | null = null;

  const read = (value: unknown): Said => ({ status: 200, body: { venueId: 'TEST', asOf: new Date().toISOString(), test: true, value } });
  const no: Said = { status: 404, body: { code: 'TEST.not_served', message: 'TEST: not served here.' } };
  const listed = () => ({
    symbol: MARKET,
    kind: 'perpetual',
    baseAsset: 'AAA',
    quoteAsset: 'USDC',
    orderTypes: ['limit', 'market'],
    timeInForce: ['GTC', 'IOC', 'ALO'],
    marginModes: ['cross', 'isolated'],
    maxLeverageBps: 200_000,
    tickSize: '0.1',
    lotSize: '0.001',
    makerFeeBps: { known: true, value: '1' },
    takerFeeBps: { known: true, value: '3.5' },
    listedBy: { known: false },
    oracleRule: { known: false },
    markRule: { known: false },
    tradingHours: { known: false },
    feed: { known: false },
    session: { known: false },
    contractSize: { known: true, value: '1' },
    mark: { known: true, value: now.mark },
    funding: { known: false },
  });
  const venue: Record<string, () => Said> = {
    status: () => ({
      status: 200,
      body: now.available
        ? {
            enabled: true,
            available: true,
            test: true,
            label: 'TEST',
            chainId: 84532,
            deposit: null,
            venue: { id: 'TEST', displayName: 'Practice', proofLevel: 'simulator', practice: now.practice },
            walletReads: null,
            builder: null,
            tradesSignedBy: 'owner_wallet',
          }
        : { enabled: true, available: false, refusal: { code: 'venue_down', detail: 'TEST: the exchange did not answer.' } },
    }),
    markets: () => read([listed()]),
    'market-states': () =>
      read({
        venue: { id: 'TEST', displayName: 'Practice', practice: true },
        test: true,
        markets: [
          {
            symbol: MARKET,
            kind: 'perpetual',
            baseAsset: 'AAA',
            quoteAsset: 'USDC',
            tickSize: '0.1',
            lotSize: '0.001',
            status: 'trading',
            session: { known: false },
            listing: { opensAt: '2026-01-01T00:00:00.000Z', delistsAt: null, routing: 'show', open: true, delisted: false },
          },
        ],
      }),
    tickers: () => read({ [MARKET]: { symbol: MARKET, mark: now.mark, ...NONE } }),
    'account-summary': () =>
      read({
        asset: 'USDC',
        equity: now.equity,
        free: now.equity,
        usedMargin: '10',
        maintenanceMargin: '5',
        marginRatio: { known: false },
        withdrawable: now.equity,
      }),
    balances: () => read([{ asset: 'USDC', free: now.equity, locked: '0', total: now.equity }]),
    positions: () =>
      read([
        {
          symbol: MARKET,
          side: 'long',
          size: now.size,
          entryPrice: '90',
          markPrice: now.mark,
          unrealisedPnl: '10',
          marginMode: 'cross',
          margin: '10',
          leverageBps: 100_000,
          liquidationPrice: { known: false },
        },
      ]),
    'orders/open': () =>
      read(
        now.orders.map((id) => ({
          venueOrderId: id,
          venueClientOrderId: null,
          symbol: MARKET,
          side: 'buy',
          type: 'limit',
          timeInForce: 'GTC',
          price: '80',
          amount: '1',
          filled: '0',
          remaining: '1',
          averagePrice: null,
          status: 'open',
          locked: '8',
          lockedAsset: 'USDC',
          reduceOnly: false,
        })),
      ),
    'orders/over-time': () =>
      read([
        {
          venueOrderId: '7',
          symbol: MARKET,
          side: 'buy',
          amount: '1',
          filled: now.overTime,
          reduceOnly: false,
          startedAt: new Date().toISOString(),
          endsAt: new Date(Date.now() + 1_800_000).toISOString(),
          startsAt: null,
        },
      ]),
    'orders/history': () => ({ status: 200, body: { venueId: 'TEST', orders: [], next: null, asOf: new Date().toISOString() } }),
    protections: () => ({ status: 200, body: { protections: [] } }),
    fills: () => read([]),
    deposits: () => read([]),
    withdrawals: () => read([]),
    arrivals: () => read([]),
    'funding-payments': () => read([]),
    'vault-holdings': () => ({ status: 422, body: { code: 'trade.venue.not_offered', message: 'TEST: none.' } }),
    lending: () => ({ status: 422, body: { code: 'trade.venue.not_offered', message: 'TEST: none.' } }),
  };
  const ok = (body: unknown): Said => ({ status: 200, body });
  const at = () => new Date().toISOString();
  const calls: Record<string, (input: { readonly chainId: number; readonly method: string; readonly reads: readonly unknown[] }) => Said> =
    {
      'embeddedWallet.read': ({ chainId, method }) =>
        ok({
          chainId,
          result:
            method === 'eth_getBlockByNumber' ? { number: '0x10', timestamp: `0x${Math.floor(Date.now() / 1000).toString(16)}` } : '0x0',
          error: null,
        }),
      'embeddedWallet.readAll': ({ chainId, reads }) => ok({ chainId, answers: reads.map(() => ({ result: '0x0', error: null })) }),
      'spaces.list': () =>
        ok([
          {
            id: 'space',
            assetId: 'USDC',
            kind: 'primary',
            name: 'TEST',
            goalTarget: null,
            lockedUntil: null,
            unlocksAt: null,
            unlockRequestedAt: null,
            billsPot: null,
            balance: now.spending,
            ledgerAccount: null,
            heldAt: {
              label: 'TEST',
              asOf: at(),
              figure: { state: 'known', source: 'TEST', amount: now.spending, asOf: at(), staleAfterMs: 60_000, reason: null },
            },
          },
        ]),
      partnerHolds: () =>
        ok({
          held: true,
          label: 'TEST',
          reported: true,
          asOf: at(),
          balances: [{ assetId: 'USDC', balance: now.spending, balanceAsOf: at(), heldBack: '0', withdrawable: now.spending }],
          holds: [],
          released: [],
        }),
      // Nothing kept yet: the app has an answer for that.
      'preferences.get': () => ok({ namespace: 'money.safe', version: now.safe, value: null }),
      'payYourself.summary': () =>
        ok({ payIn: { unset: 'TEST' }, partnerFee: null, realised: { unread: 'TEST' }, moves: [], credits: [], rule: null }),
      'embeddedWallet.status': () => ({
        status: 200,
        body: {
          wallet: {
            address: WALLET,
            providerWalletId: 'w',
            provider: 'turnkey',
            idempotencyKey: 'k',
            createdAt: '2026-12-01T00:00:00.000Z',
            test: false,
            holdsKey: false,
          },
          provider: { id: 'turnkey', displayName: 'P', test: false, capabilities: { export: true, recovery: true } },
          gasSponsor: { set: false, code: 'wallet.gas_sponsor_unset' },
        },
      }),
    };

  const partOf = (path: string): Part =>
    /^\/api\/(?:v1\/(?:venue|together)|trade)\b/.test(path)
      ? 'trade'
      : path.startsWith('/api/identity/')
        ? 'identity'
        : /^\/api\/(?:bank|v1\/bank)\b/.test(path)
          ? 'bank'
          : 'protocol';
  const one = (href: string): Said => {
    const url = new URL(href, 'https://test');
    asked.push({ at: Date.now(), path: url.pathname });
    const at = /^\/api\/v1\/venue\/(.+)$/.exec(url.pathname)?.[1];
    if (at) return venue[at]?.() ?? no;
    const names = /\/trpc\/(.+)$/.exec(url.pathname)?.[1]?.split(',');
    if (!names) return no;
    const inputs = JSON.parse(url.searchParams.get('input') ?? '{}');
    const all = names.map((name, i) => {
      const said = calls[decodeURIComponent(name)]?.(url.searchParams.has('batch') ? inputs[i] : inputs);
      return said
        ? { result: { data: said.body } }
        : { error: { message: 'TEST: not served here.', data: { code: 'NOT_FOUND', httpStatus: 404 } } };
    });
    const first = calls[decodeURIComponent(names[0]!)] ? 200 : 404;
    return url.searchParams.has('batch') ? { status: 207, body: all } : { status: first, body: all[0] };
  };
  const slowly = async (input: unknown, init?: RequestInit): Promise<Response> => {
    sent.push(Date.now());
    if (busy.ms > 0) {
      const due = Date.now() + busy.ms;
      await new Promise<void>((go, no) => {
        thinking.add({ due, go });
        init?.signal?.addEventListener('abort', () => no(init.signal!.reason), { once: true });
      });
    }
    return answer(input, init);
  };
  const answer = async (input: unknown, init?: RequestInit): Promise<Response> => {
    const href = String(input instanceof Request ? input.url : input);
    const url = new URL(href, 'https://test');
    const is = away.get(partOf(url.pathname));
    if (is) asked.push({ at: Date.now(), path: url.pathname });
    if (is === 'refused') throw new TypeError('Failed to fetch');
    if (is === 'door') return Response.json({ code: 'edge.upstream_unavailable', message: 'TEST: away.' }, { status: 503 });
    if (is === 'silent')
      return new Promise((_, no) => init?.signal?.addEventListener('abort', () => no(init.signal!.reason), { once: true }));
    if (url.pathname.endsWith('/auth.refresh')) {
      good = 'TEST-renewed';
      return Response.json({ result: { data: session(good) } });
    }
    const sent = new Headers(init?.headers).get('authorization');
    if (sent && good !== null && sent !== `Bearer ${good}`)
      return Response.json({ error: { message: 'TEST: over.', data: { code: 'UNAUTHORIZED', httpStatus: 401 } } }, { status: 401 });
    if (url.pathname === '/api/v1/together') return Response.json({ answers: url.searchParams.getAll('ask').map(one) });
    const said = one(href);
    return Response.json(said.body, { status: said.status });
  };

  /** The one line that brings the prices. It ends with the services and opens again when they are back. */
  class FakeSocket {
    onopen: ((event: unknown) => void) | null = null;
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onerror: ((event: unknown) => void) | null = null;
    onclose: ((event: unknown) => void) | null = null;
    private beat: ReturnType<typeof setInterval> | undefined;
    constructor() {
      setTimeout(() => {
        if (away.has('trade')) return this.end();
        sockets.add(this);
        this.onopen?.({});
      }, 5);
    }
    send(text: string) {
      const said = JSON.parse(text) as { op: string; id: string; channels: { ch: string; market?: string }[] };
      if (said.op !== 'subscribe') return;
      this.tell({ op: 'ack', id: said.id, results: said.channels.map(({ ch, market }, i) => ({ i, ok: ch === 'marks', market })) });
      if (!said.channels.some(({ ch }) => ch === 'marks')) return;
      const marks = (type: string) => this.tell({ ch: 'marks', data: { type, marks: { [MARKET]: now.mark }, at: Date.now() } });
      marks('snapshot');
      this.beat ??= setInterval(() => marks('update'), 1_000);
    }
    private tell(body: unknown) {
      this.onmessage?.({ data: JSON.stringify(body) });
    }
    end() {
      this.close();
      this.onclose?.({});
    }
    close() {
      clearInterval(this.beat);
      sockets.delete(this);
    }
  }

  return {
    now,
    busy,
    sent,
    asked,
    away,
    market: MARKET,
    begin(line: boolean) {
      if (!vi.isFakeTimers()) throw new Error('these services live by the test’s clock: start it first');
      setInterval(thought, 100);
      vi.stubGlobal('fetch', slowly);
      vi.stubGlobal('WebSocket', line ? FakeSocket : undefined);
    },
    goes(how: Away, parts: readonly Part[] = ALL) {
      for (const part of parts) away.set(part, how);
      if (parts.includes('trade')) for (const one of sockets) one.end();
    },
    /** Every sign-in there was is over: only the one they give next counts. */
    endsSignIns() {
      good = '';
    },
    /** They are there again, and meanwhile everything of the account has moved. */
    comesBack(parts: readonly Part[] = ALL) {
      for (const part of parts) away.delete(part);
      Object.assign(now, { equity: '900', size: '2', orders: ['b'], mark: '110', spending: '60', safe: 2 });
    },
  };
}
