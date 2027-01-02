// @vitest-environment happy-dom
/**
 * The same person with the front open twice, over one server. A copy puts another account behind their address, and clearing it brings the one
 * before back: whatever tab does it, no figure in the other is ever made of both.
 */
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { frontPages } from './front.testkit';
import type { Known, Live, Plug } from '../../plug';

/** Made up, like every account here. */
const ME = `0x${'a1'.repeat(20)}`;
const THERE = `0x${'c0'.repeat(20)}`;
const NOW = Date.parse('2026-12-25T04:00:00Z');
const iso = (ago = 0) => new Date(Date.now() - ago).toISOString();
const HOUR = 3_600_000;
/** What lies in their own wallet, whatever stands in trading: 7,760.34 dollars. */
const DOLLAR = `0x${'d0'.repeat(20)}`;
const IN_WALLET = 7_760_340_000n;

const server = vi.hoisted(() => ({
  rest: (_path: string, _query: Record<string, string | undefined>): unknown => null,
  call: (_path: string, _input: Record<string, unknown>): unknown => null,
}));
vi.mock('../../../features/session/session-api', () => {
  const lost = { ok: false, reason: 'error', message: 'No answer.' };
  const client = {
    canWrite: () => true,
    query: async () => lost,
    mutate: async () => lost,
    // What the page's own shape doesn't take is no answer either, as in the real one.
    rest: async (
      path: string,
      shape: { safeParse(of: unknown): { success: boolean; data?: unknown; error?: unknown } },
      how: { query?: Record<string, string> } = {},
    ) => {
      const answer = server.rest(path, how.query ?? {});
      if (answer === null) return lost;
      const read = shape.safeParse(answer);
      if (!read.success) throw new Error(`${path}: ${String(read.error)}`);
      return { ok: true, data: read.data };
    },
    call: async ({ path }: { path: string }, input: Record<string, unknown> = {}) => {
      const data = server.call(path, input);
      return data === null ? lost : { ok: true, data };
    },
  };
  return { sessionApi: () => client };
});
// Their wallet is only read here, through our own service: as a browser's wallet it would ask a node on the network.
vi.mock('../../../features/protocol/embedded-wallet/announced-wallet', () => ({ announcedWallet: () => null }));
vi.mock('../../../features/session/page-session', () => {
  const state = { session: { userId: 'ann', accessToken: 'x' }, restoring: false, restoreFailed: false };
  return {
    pageSession: { getState: () => state, subscribe: () => () => undefined, retryRestore: () => undefined },
    arrive: () => undefined,
  };
});

type Fill = {
  symbol: string;
  side: 'buy' | 'sell';
  amount: string;
  price: string;
  venueFee: string;
  realisedPnl: string | null;
  positionBefore?: string;
  ago: number;
};
let made = 0;
const fill = ({ ago, ...one }: Fill) => ({
  fillId: `fill-${(made += 1)}`,
  venueClientOrderId: `0x${String(made).padStart(32, '0')}`,
  role: 'taker' as const,
  builderFee: '0',
  feeAsset: 'USDC',
  filledAt: iso(ago),
  ...one,
});

/** One practice exchange: the person's own account, and a copy that takes its place under the same address. */
function exchange() {
  const own = {
    equity: '9953.90',
    fills: [
      fill({
        symbol: 'SOL-PERP',
        side: 'buy',
        amount: '100',
        price: '60',
        venueFee: '2.7',
        realisedPnl: '0',
        positionBefore: '0',
        ago: 3 * HOUR,
      }),
      fill({
        symbol: 'SOL-PERP',
        side: 'sell',
        amount: '100',
        price: '59.9',
        venueFee: '2.7',
        realisedPnl: '-10',
        positionBefore: '100',
        ago: 2 * HOUR,
      }),
    ],
  };
  const copy = {
    equity: '460000',
    fills: [
      fill({
        symbol: 'BTC-PERP',
        side: 'buy',
        amount: '10',
        price: '60000',
        venueFee: '270',
        realisedPnl: '0',
        positionBefore: '0',
        ago: 48 * HOUR,
      }),
    ],
  };
  const all = { '1': own, '2': copy };
  let stands: '1' | '2' = '1';
  let copied: string | null = null;
  /** What the copied account did before is still being read, so none of it is on any list. */
  let late = false;
  const as = (value: unknown) => ({ venueId: 'v', account: stands, value, asOf: iso() });
  const view = (over = {}) => ({
    reading: null,
    stands,
    traded: false,
    copy:
      copied === null
        ? null
        : {
            address: THERE,
            at: copied,
            steady: true,
            there: '460000',
            here: '460000',
            elsewhere: null,
            left: [],
            leftInAll: 0,
            turned: [],
            reading: '1-1',
            copiedAt: copied,
            positions: 1,
            orders: 0,
            coins: 0,
            past: { state: late ? 'coming' : 'here', trades: late ? 0 : 1, tradesFrom: null, fundingFrom: null, older: false, left: 0 },
          },
    refused: null,
    ...over,
  });
  server.rest = (path, query) => {
    const now = all[stands];
    const btc = stands === '2';
    if (path === '/venue/status')
      return {
        enabled: true,
        available: true,
        venue: { id: 'v', displayName: 'Hyperliquid', proofLevel: 'simulator', practice: true },
        test: false,
        chainId: 84532,
        deposit: { chainId: 84532, token: DOLLAR, tokenDecimals: 6, address: THERE, asset: 'USDC' },
        builder: null,
      };
    if (path === '/venue/fills') return as(btc && late ? [] : now.fills.filter((one) => one.filledAt >= query.since!));
    if (path === '/venue/positions')
      return as(
        btc
          ? [
              {
                symbol: 'BTC-PERP',
                side: 'long',
                size: '10',
                entryPrice: '60000',
                markPrice: '61000',
                unrealisedPnl: '10000',
                marginMode: 'cross',
                margin: '15000',
                leverageBps: 400_000,
                liquidationPrice: { known: true, value: '20000' },
              },
            ]
          : [],
      );
    if (path === '/venue/balances') return as([{ asset: 'USDC', free: now.equity, locked: '0', total: now.equity, subAccount: null }]);
    if (path === '/venue/account-summary')
      return as({
        asset: 'USDC',
        equity: now.equity,
        free: now.equity,
        usedMargin: '0',
        maintenanceMargin: '0',
        marginRatio: { known: false },
        withdrawable: now.equity,
      });
    if (path === '/venue/account-history') {
      const line = (value: string) => ({
        known: true,
        value: [
          { at: iso(24 * HOUR), value: '0' },
          { at: iso(), value },
        ],
      });
      return as({ range: query.range, asset: 'USDC', accountValue: line(now.equity), pnl: line('1') });
    }
    if (path === '/venue/lending') return as(null);
    if (path === '/venue/orders/history') return { venueId: 'v', account: stands, asOf: iso(), orders: [], next: null };
    const lists = ['orders/open', 'funding-payments', 'arrivals', 'departures', 'own-moves', 'deposits', 'withdrawals'];
    return lists.some((one) => path === `/venue/${one}`) ? as([]) : null;
  };
  server.call = (path, input) => {
    if (path === 'accountCopy.clear') [stands, copied] = ['1', null];
    if (path === 'accountCopy.read') [stands, copied, late] = ['2', iso(), true];
    if (path.startsWith('accountCopy.')) return path === 'accountCopy.books' ? { books: [] } : view();
    // they have this one wallet and no other: without that answer no sum is said, because another one could be missing in it
    if (path === 'venueWallet.status') return { connections: [], made: { address: ME, status: 'live' } };
    if (path.includes('mbeddedWallet') && path.endsWith('status'))
      return {
        wallet: {
          address: ME,
          providerWalletId: 'w',
          provider: 'turnkey',
          idempotencyKey: 'k',
          createdAt: iso(),
          test: false,
          holdsKey: false,
        },
        provider: { id: 'turnkey', displayName: 'P', test: false, capabilities: { export: true, recovery: true } },
      };
    if (path === 'embeddedWallet.read' || path === 'embeddedWallet.readAll') {
      const hex = (n: bigint | number) => `0x${n.toString(16)}`;
      const says: Record<string, unknown> = {
        eth_getBlockByNumber: { number: hex(7), timestamp: hex(Math.floor(Date.now() / 1000)) },
        eth_getBalance: hex(0),
        eth_call: hex(IN_WALLET),
      };
      const answer = (method: unknown) => ({ result: says[String(method)] ?? null, error: null });
      if (path === 'embeddedWallet.read') return { chainId: 84532, ...answer(input['method']) };
      return { chainId: 84532, answers: (input['reads'] as { method: string }[]).map(({ method }) => answer(method)) };
    }
    return null;
  };
  return {
    /** The past of the copy is there. */
    arrive: () => void (late = false),
    /** Another order of theirs fills on the account that stands there now. */
    trade: (one: Omit<Fill, 'ago'>) => void all[stands].fills.push(fill({ ...one, ago: 0 })),
  };
}

const ends: (() => void)[] = [];
/** One tab: the front's own data, with modules of its own, as each tab has them. */
async function tab(): Promise<Plug> {
  vi.resetModules();
  const { openPlug } = await front();
  const { plug, stop } = openPlug();
  ends.push(stop);
  return plug;
}
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const said = <T>(one: Known<T>): T | null => ('value' in one ? one.value : null);
/** Everything a page can look at without asking for something, by its name. */
function lives(plug: Plug): [string, Live<unknown>][] {
  const of = (at: object, name: string) =>
    Object.entries(at).flatMap(([key, one]): [string, Live<unknown>][] =>
      one !== null && typeof one === 'object' && 'read' in one && 'watch' in one ? [[`${name}${key}`, one as Live<unknown>]] : [],
    );
  const { markets: _all, quotes: _prices, ...own } = plug;
  return [...of(own, ''), ...of(plug.money ?? {}, 'money.')];
}

let front: () => Promise<typeof import('../index')>;
beforeAll(async () => {
  front = await frontPages({
    '../../features/session/session-api.ts': () => import('../../../features/session/session-api'),
    '../../features/protocol/embedded-wallet/announced-wallet.ts': () =>
      import('../../../features/protocol/embedded-wallet/announced-wallet'),
    '../../features/session/page-session.ts': () => import('../../../features/session/page-session'),
  });
});
beforeEach(() => void vi.useFakeTimers({ now: NOW }));
afterEach(() => {
  for (const end of ends.splice(0)) end();
  localStorage.clear();
  vi.useRealTimers();
});

/**
 * Watches everything one tab can show, as its screens do, and writes down each figure that Activity ever adds up and each value in which both
 * accounts stand: the person's own knows only SOL here, and the copy only BTC.
 */
function follow(plug: Plug) {
  // Nobody says here what the wallet did, so only what its trades came to is ever added up.
  const activity = plug.money!.activity({ what: 'trades' });
  const both = new Set<string>();
  const sums = new Set<string>();
  /** What the page says stands here, with the money beside it. */
  const beside = new Set<string>();
  /** Every total that ever stood, with the money in trading. */
  const totals = new Set<string>();
  /** Where the line of everything ended. */
  const lineEnds = new Set<number>();
  const line = plug.worth('1W', 'everything');
  const all = [...lives(plug), ['activity', activity], ['everything', plug.money!.activity({})], ['line', line]] as [
    string,
    Live<unknown>,
  ][];
  /** What each last said. The same value again says the same, so only a new one is looked through. */
  const seen = new Map<string, unknown>();
  const look = () => {
    for (const [name, live] of all) {
      const says = live.read();
      if (seen.has(name) && seen.get(name) === says) continue;
      seen.set(name, says);
      const text = JSON.stringify(says) ?? '';
      if (text.includes('SOL') && text.includes('BTC')) both.add(`${name}: ${text}`);
    }
    const [copy, money] = [plug.copy && said(plug.copy.now.read()), said(plug.account.read())];
    if (copy && money && copy.at !== 'reading') beside.add(`${copy.at} ${money.equity}`);
    if (money?.everything) totals.add(`${money.everything} with ${money.equity}`);
    const end = said(line.read())?.at(-1);
    if (end) lineEnds.add(end.v);
    const now = said(activity.read());
    if (now?.sums) sums.add(`${now.sums.fees} ${now.sums.closed} of ${now.lines.map((one) => one.market).join(' ')}`);
  };
  for (const [, live] of all) ends.unshift(live.watch(look));
  look();
  return {
    both,
    sums,
    beside,
    totals,
    lineEnds,
    look,
    /** What was summed up from its trades: nothing is, before all of them are there. */
    summed: () => [plug.money!.trades!, plug.money!.years!, plug.money!.days!('ALL')].map((live) => live.read().is),
    now: () => ({ activity: said(activity.read()), account: said(plug.account.read()), copy: said(plug.copy!.now.read()) }),
  };
}

// Catches: an account was copied in one tab, and Activity in the other added its trades to the person's own: the fees of both in one figure, and
// after the copy was cleared a profit that nobody had made, for minutes.
it('shows only the account that stands there, in both tabs and in both directions', { timeout: 180_000 }, async () => {
  const there = exchange();
  const [one, two] = [await tab(), await tab()];
  const [first, second] = [follow(one), follow(two)];
  const own = '-5.4 -10 of SOL-PERP SOL-PERP';
  const [copied, halved] = ['-270 0 of BTC-PERP', '-407.25 5000 of BTC-PERP BTC-PERP'];
  const stands = (fees: string, everything: string, at: string) => {
    for (const tabs of [first, second]) {
      const now = tabs.now();
      expect(now.activity?.sums?.fees).toBe(fees);
      expect(now.account).toMatchObject({ equity: everything });
      expect(now.copy).toMatchObject({ at });
    }
  };
  await pass(1_000);
  // the page follows it as soon as the exchange has said that it is a practice one
  for (const { copy } of [one, two]) ends.unshift(copy!.now.watch(() => [first, second].forEach(({ look }) => look())));
  await pass(10_000);
  stands('-5.4', '9953.90', 'none');

  void two.copy!.read({ address: THERE });
  await pass(10_000);
  for (const { now, summed } of [first, second]) {
    // not even "nothing has happened yet"
    expect(now()).toMatchObject({ activity: null, account: { equity: '460000' } });
    expect(summed()).toEqual(['loading', 'loading', 'loading']);
  }
  there.arrive();
  await pass(10_000);
  stands('-270', '460000', 'copied');
  there.trade({
    symbol: 'BTC-PERP',
    side: 'sell',
    amount: '5',
    price: '61000',
    venueFee: '137.25',
    realisedPnl: '5000',
    positionBefore: '10',
  });
  await pass(10_000);
  stands('-407.25', '460000', 'copied');

  void two.copy!.clear(true);
  await pass(10_000);
  stands('-5.4', '9953.90', 'none');

  for (const { both, sums, beside, totals, lineEnds } of [first, second]) {
    expect([...both]).toEqual([]);
    expect([...beside]).toEqual(['none 9953.90', 'copied 460000']);
    expect([...sums]).toEqual([own, copied, halved]);
    // their own wallet is in their own total, and never for a moment in the total of a copy
    expect([...totals]).toEqual(['17714.24 with 9953.90', '460000 with 460000']);
    // and so does the line of the copy. Their own needs what the wallet did before, and nobody says that here.
    expect([...lineEnds]).toEqual([460000]);
  }
});
