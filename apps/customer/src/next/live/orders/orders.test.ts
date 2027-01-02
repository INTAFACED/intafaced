import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createVenueActions, type OrderIntent } from '../../../features/trade/plain';
import { deskMemory } from '../../../features/trade/venue/send-memory';
import { add, dec, str, sub } from '../../../data/decimal';
import type { Draft, Reviewed } from '../../plug';
import { createOrders, type OrdersDeps } from './engine';

const OWNER = '0x00000000000000000000000000000000000000a1';
const T0 = Date.parse('2026-12-13T00:00:00.000Z');
const ok = <T>(data: T) => ({ ok: true as const, data });
const lost = { ok: false as const, reason: 'uncertain' as const, message: 'the connection was cut' };

interface Intent {
  kind: string;
  side: 'buy' | 'sell';
  type: string;
  price: string;
  amount: string;
  reduceOnly: boolean;
  clientOrderKey: string;
  actionKey?: string;
  trigger?: { price: string; source: string; role: string } | null;
  leverageBps?: number;
  marginMode?: 'cross' | 'isolated';
  orders: [Intent, ...Intent[]];
}
type Turn = (lock: { name: string } | null) => Promise<unknown>;
type Ask = { ifAvailable?: boolean; mode?: 'shared' | 'exclusive' };

/** An exchange with our service in front of it: every order it holds, and what the way back to the browser does. */
function world() {
  const held = new Map<string, { id: string; intent: Intent; stop: string | null }>();
  const prepared = new Map<string, { intent: Intent; reviewedAt?: string; signed: number | null; withdrawn: boolean; accepted: boolean }>();
  const box = new Map<string, string>();
  const state = {
    submits: 0,
    way: 'open' as 'open' | 'cut before' | 'cut after' | 'exchange silent',
    settle: true,
    /** Until then the exchange's list of orders lags: it took the order, and asked by its name it knows none. */
    shownFrom: 0,
    /** What the exchange's own reply to an order says of it is handed on, also while its list lags. */
    saysFilled: false,
    /** It went to an exchange that our service no longer has. */
    former: false,
    reads: true,
    account: true,
    /** What the account says is set aside for all its trades. */
    aside: '0',
    /** The trade has a margin of its own. */
    apart: false,
    /** How the market is set for the next trade in it. */
    set: { leverageBps: 50_000, marginMode: 'cross' as 'cross' | 'isolated' },
    /** The exchange takes a change of it and never shows it. */
    setSlow: false,
    /** The margins the market takes. */
    modes: ['cross', 'isolated'],
    margin: '100',
    ask: '3000',
    askAt: 0,
    exitsWithEntry: true,
    stopRefused: false,
    preview: null as null | { code: string; message: string },
    /** The exchange takes everything but an order. */
    noOrders: false,
    position: null as null | { side: 'long' | 'short'; size: string },
    /** How often the exchange still shows a position that was just closed. Its stop rests until somebody cancels it. */
    slow: 0,
    /** Whether our service refuses a second order beside the one it holds the market for. */
    holdsMarket: false,
    /** The wallet says no. */
    declines: false,
    /** What a browser says when the file that signs doesn't come. */
    gone: null as string | null,
    goneAfter: null as { submits: number; why: string } | null,
    closed: null as null | { side: 'long' | 'short'; size: string },
    storage: true,
  };
  /** The action our service holds the market for: from the moment it is ready until it is given back or answered. */
  const turn = { holder: null as string | null };
  /** Every fill the exchange made at market, with what was held before it: 4.5 for the exchange and 1 for us in 10,000. */
  const fills: Record<string, unknown>[] = [];
  const stamp = (at = Date.now()) => new Date(at).toISOString();
  const as = <T>(value: T, at = Date.now()) => ok({ venueId: 'sim', value, asOf: stamp(at) });
  const market = {
    symbol: 'ETH-PERP',
    kind: 'perpetual',
    baseAsset: 'ETH',
    quoteAsset: 'USDC',
    status: 'open',
    tickSize: '0.1',
    lotSize: '0.01',
    minOrderNotional: '10',
    maxLeverageBps: 500_000,
    marginModes: ['cross', 'isolated'],
    orderTypes: ['market', 'limit'],
    timeInForce: ['GTC', 'IOC'],
    triggerSources: ['mark'],
    marginAssets: ['USDC'],
    mark: { known: true, value: '3000' },
    takerFeeBps: { known: false },
    makerFeeBps: { known: false },
    feeTerms: { known: true, value: { feeTimes: '1', rebateTimes: '1' } },
    initialMarginBps: null,
    maintenanceMarginBps: null,
    marginTiers: {
      known: true,
      value: [{ fromNotional: '0', maxLeverageBps: 500_000, maintenanceRate: '0.01', maintenanceDeduction: '0' }],
    },
    feed: { known: true, value: { state: 'live', lastOracleUpdateAt: stamp() } },
  };
  const legsOf = (intent: Intent): [Intent, ...Intent[]] => (intent.kind === 'place_orders' ? intent.orders : [intent]);
  const apply = (key: string) => {
    const row = prepared.get(key)!;
    row.accepted = true;
    if (row.intent.kind === 'update_leverage') {
      const { leverageBps, marginMode } = row.intent;
      if (!state.setSlow) state.set = { leverageBps: leverageBps!, marginMode: marginMode! };
      return;
    }
    const [entry, ...exits] = legsOf(row.intent);
    held.set(key, { id: key, intent: entry, stop: state.stopRefused ? null : (exits[0]?.trigger?.price ?? null) });
    if (entry.reduceOnly && state.slow > 0) state.closed = state.position;
    if (entry.kind === 'place_order' && entry.type === 'market') {
      const value = 3000 * Number(entry.amount);
      fills.push({
        fillId: key,
        symbol: 'ETH-PERP',
        side: entry.side,
        amount: entry.amount,
        price: '3000',
        positionBefore: entry.reduceOnly ? entry.amount : '0',
        realisedPnl: '0',
        venueFee: String((value * 4.5) / 10_000),
        builderFee: String(value / 10_000),
        filledAt: stamp(),
      });
      state.position = entry.reduceOnly ? null : { side: entry.side === 'buy' ? 'long' : 'short', size: entry.amount };
    }
  };
  const orderOf = (intent: Intent, over = {}) => ({
    venueOrderId: '1',
    venueClientOrderId: intent.clientOrderKey,
    symbol: 'ETH-PERP',
    side: intent.side,
    type: intent.type,
    timeInForce: 'IOC',
    price: intent.price,
    amount: intent.amount,
    filled: intent.trigger ? '0' : intent.amount,
    remaining: intent.trigger ? intent.amount : '0',
    averagePrice: '3000',
    status: intent.trigger ? 'open' : 'filled',
    locked: '0',
    lockedAsset: 'USDC',
    reduceOnly: intent.reduceOnly,
    trigger: intent.trigger ? { ...intent.trigger, state: 'waiting', triggeredAt: null, failure: null } : null,
    ...over,
  });
  const answer = (key: string) => {
    const legs = legsOf(prepared.get(key)!.intent);
    const shown = (intent: Intent) => Date.now() >= state.shownFrom || (state.saysFilled && !intent.trigger);
    const taken = (intent: Intent) => ({
      definite: true,
      accepted: true,
      venueRef: '1',
      order: shown(intent) ? orderOf(intent) : null,
      asOf: stamp(),
    });
    const turnedDown = {
      definite: true,
      accepted: false,
      refusal: { venueId: 'sim', code: 'bad', detail: 'no stop today' },
      asOf: stamp(),
    };
    if (legs.length === 1) return taken(legs[0]);
    return {
      ...taken(legs[0]),
      order: null,
      legs: [taken(legs[0]), ...legs.slice(1).map((leg: Intent) => (state.stopRefused ? turnedDown : taken(leg)))],
    };
  };
  const read = <T>(value: () => T, at?: () => number) =>
    vi.fn(async () =>
      state.reads ? as(value(), at?.()) : { ok: false as const, reason: 'error' as const, message: 'It could not be read.' },
    );
  const venue = {
    markets: read(() => [{ ...market, marginModes: state.modes }]),
    bestPrices: vi.fn(async () =>
      ok({
        venueId: 'sim',
        value: { symbol: 'ETH-PERP', bid: '2999.9', ask: state.ask },
        asOf: stamp(Date.now() - state.askAt),
        slippageCapBps: { known: true, value: '50' },
      }),
    ),
    positions: read(() => {
      const open = state.position ?? (state.closed && state.slow-- > 0 ? state.closed : null);
      return open
        ? [
            {
              symbol: 'ETH-PERP',
              side: open.side,
              size: open.size,
              entryPrice: '3000',
              markPrice: '3000',
              liquidationPrice: { known: false },
              unrealisedPnl: '0',
              marginMode: state.apart ? 'isolated' : 'cross',
              leverageBps: 50_000,
              margin: state.margin,
            },
          ]
        : [];
    }),
    openOrders: read(() =>
      state.position || state.closed
        ? [...held.values()].flatMap(({ id, intent, stop }) =>
            stop
              ? [
                  orderOf({
                    ...intent,
                    side: 'sell',
                    reduceOnly: true,
                    clientOrderKey: `${id}:stop`,
                    trigger: { price: stop, source: 'mark', role: 'stop_loss' },
                  }),
                ]
              : [],
          )
        : [],
    ),
    fills: read(() => fills),
    fundingPayments: read(() => []),
    entryExits: vi.fn(async () => ok({ exits: [] })),
    accountSummary: vi.fn(async () =>
      state.account
        ? as({
            asset: 'USDC',
            equity: '10000',
            free: state.aside === '0' ? '10000' : '9000',
            usedMargin: state.aside,
            crossAvailable: { known: true, value: '10000' },
          })
        : { ok: false as const, reason: 'error' as const, message: 'It could not be read.' },
    ),
    feeTier: vi.fn(async () =>
      as({ account: { perpetual: { takerFeeBps: { known: true, value: '4.5' }, makerFeeBps: { known: true, value: '1.5' } } } }),
    ),
    leverageChange: read(() => ({
      symbol: 'ETH-PERP',
      leverageBps: 100_000,
      marginMode: state.apart ? 'isolated' : 'cross',
      positionSize: '1',
      marginNow: '100',
      marginAfter: '50',
      difference: '-50',
    })),
    leverage: read(() => ({ symbol: 'ETH-PERP', ...state.set })),
    protectionAgent: vi.fn(async () => ok({ approved: true })),
    builderFeeApproval: vi.fn(async () => as('1')),
    preview: vi.fn(async () => (state.preview ? { ok: false as const, reason: 'refused' as const, ...state.preview } : as({}))),
    orderByClientId: vi.fn(async (_owner: string, id: string) => {
      if (!state.settle) return lost;
      if (Date.now() < state.shownFrom) return as(null);
      const row = [...held.values()].find((one) => idOf(one.intent.clientOrderKey) === id);
      // It knows the stop and the target it took along with an order by their own names too.
      const along = [...prepared.values()].flatMap((one) => (one.accepted && !state.stopRefused ? legsOf(one.intent).slice(1) : []));
      const one = row?.intent ?? along.find((leg) => idOf(leg.clientOrderKey) === id);
      return as(one ? orderOf(one) : null);
    }),
    prepare: vi.fn(async ({ intent, actionKey, reviewedAt }: { intent: Intent; actionKey: string; reviewedAt?: string }) => {
      const key = intent.actionKey ?? intent.clientOrderKey ?? actionKey;
      if (state.holdsMarket && turn.holder !== null && turn.holder !== key)
        return { ok: false as const, reason: 'error' as const, code: 'trade.venue_market_busy', message: 'another order still waits' };
      turn.holder = key;
      if (!prepared.has(key)) prepared.set(key, { intent, reviewedAt, signed: null, withdrawn: false, accepted: false });
      const row = prepared.get(key)!;
      const id = intent.clientOrderKey ? idOf(intent.clientOrderKey) : null;
      return ok({
        actionKey: key,
        reused: false,
        signed: row.signed !== null,
        lastOutcome: null,
        prepared: {
          digest: `0x${key}`,
          nonce: '1',
          venueClientOrderId: id,
          typedData: { domain: { name: 'INTAFACED Practice' }, types: {}, primaryType: 'x', message: {} },
          signer: { role: 'owner', address: OWNER },
        },
      });
    }),
    release: vi.fn(async (key: string) => {
      if (turn.holder === key) turn.holder = null;
      return ok({ state: 'free' as const });
    }),
    submit: vi.fn(async (key: string) => {
      state.submits += 1;
      if (state.way === 'cut before') return lost;
      const row = prepared.get(key)!;
      if (row.withdrawn)
        return ok({
          outcome: {
            definite: true,
            accepted: false,
            refusal: { venueId: 'sim', code: 'never_sent', detail: 'withdrawn' },
            asOf: stamp(),
          },
        });
      // The service's own rule: the same order, signed after this review was opened, isn't sent again.
      const asks = (intent: Intent) =>
        JSON.stringify(
          legsOf(intent)
            .slice(0, 1)
            .map((o) => [o.kind, o.side, o.type, o.amount, o.reduceOnly]),
        );
      const since = row.reviewedAt ? Date.parse(row.reviewedAt) : Infinity;
      if (
        [...prepared.values()].some(
          (one) => one !== row && one.signed !== null && one.signed >= since && asks(one.intent) === asks(row.intent),
        )
      )
        return {
          ok: false as const,
          reason: 'refused' as const,
          code: 'trade.venue_same_order_sent',
          message: 'This same order was already sent.',
        };
      row.signed ??= Date.now();
      if (state.noOrders && legsOf(row.intent)[0].kind === 'place_order')
        return ok({
          outcome: { definite: true, accepted: false, refusal: { venueId: 'sim', code: 'bad', detail: 'not today' }, asOf: stamp() },
        });
      if (state.way === 'exchange silent') return lost;
      apply(key);
      if (state.way === 'cut after') return lost;
      turn.holder = null;
      return ok({ outcome: answer(key) });
    }),
  };
  const api = {
    call: vi.fn(async (record: { name: string }, input: { actionKey: string }) => {
      if (record.name !== 'trade.venueAction.settle') return ok({ today: null, cooling: null });
      if (!state.settle) return lost;
      if (state.former) return ok({ state: 'elsewhere', detail: null });
      const row = prepared.get(input.actionKey)!;
      if (row.signed === null) {
        row.withdrawn = true;
        return ok({ state: 'never_sent', detail: null });
      }
      // The service knows until when the exchange would still take the signature.
      return ok({ state: row.accepted ? 'accepted' : Date.now() > T0 + 2 * 86_400_000 ? 'lapsed' : 'waiting', detail: null });
    }),
  };
  const status = {
    venue: { id: 'sim', practice: false },
    chainId: 1,
    tradesSignedBy: 'owner_wallet',
    builder: { address: '0x00000000000000000000000000000000000000b9', feeBps: '1' },
    closeSlippageBps: 1000,
  };
  /** The browser's own locks: several may share one, and nobody shares one that is held alone. */
  const taken = new Map<string, number>();
  const locks = {
    request: async (name: string, a: Turn | Ask, b?: Turn) => {
      const run = b ?? (a as Turn);
      const { ifAvailable = false, mode = 'exclusive' }: Ask = b ? (a as Ask) : {};
      const free = () => (mode === 'shared' ? (taken.get(name) ?? 0) >= 0 : (taken.get(name) ?? 0) === 0);
      if (!free() && ifAvailable) return run(null);
      while (!free()) await Promise.resolve();
      const mine = mode === 'shared' ? 1 : -1;
      taken.set(name, (taken.get(name) ?? 0) + mine);
      try {
        return await run({ name });
      } finally {
        taken.set(name, (taken.get(name) ?? 0) - mine);
      }
    },
  };
  const storage = {
    getItem: (k: string) => box.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (!state.storage) throw new Error('full');
      box.set(k, v);
    },
    removeItem: (k: string) => void box.delete(k),
    key: (i: number) => [...box.keys()][i] ?? null,
    get length() {
      return box.size;
    },
  };
  const acting = () => ({
    owner: OWNER,
    venue,
    sign: async () => {
      if (state.gone) throw new TypeError(state.gone);
      if (state.goneAfter && state.submits >= state.goneAfter.submits) throw new TypeError(state.goneAfter.why);
      return state.declines ? { status: 'rejected', signature: '' } : { status: 'signed', signature: '0x1' };
    },
    connect: async () => ({ ok: true }),
    session: () => null,
    say: (w: string) => w,
  });
  const deps = (): OrdersDeps =>
    ({
      api: () => api,
      venue: () => venue,
      status: () => ({ ...status, exitsWithEntry: state.exitsWithEntry }),
      acting,
      box: storage,
      locks,
      depth: () => ({
        bids: [{ price: '2999.9', size: '50' }],
        asks: [
          { price: '3000', size: '0.25' },
          { price: '3001', size: '50' },
        ],
      }),
    }) as never;
  /** Another tab, or the same one after a reload: nothing is shared but what the browser keeps. */
  const tab = (over: Partial<OrdersDeps> = {}) => createOrders({ ...deps(), ...over });
  /** The same person on another device: nothing is shared at all but the account. */
  const device = () => {
    const kept = new Map<string, string>();
    const own = {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => void kept.set(k, v),
      removeItem: (k: string) => void kept.delete(k),
      key: (i: number) => [...kept.keys()][i] ?? null,
      get length() {
        return kept.size;
      },
    };
    const alone = { request: (_name: string, a: Turn | Ask, b?: Turn) => (b ?? (a as Turn))({ name: 'own' }) };
    return tab({ box: own, locks: alone } as never);
  };
  /** Today's desk in the same browser, with its own way to send and the same memory. */
  const desk = () => {
    vi.stubGlobal('navigator', { locks });
    const memory = deskMemory(() => ({ owner: OWNER, api, venue, say: (words: string) => words }) as never, storage);
    const actions = createVenueActions(acting as never, memory);
    return { press: (draft: string) => actions.run(deskBuy(draft)) };
  };
  return { state, status, held, market, venue, api, box, tab, device, desk };
}
let idOf: (key: string) => string;

const buy = (over: Partial<Extract<Draft, { do: 'open' }>> = {}): Draft => ({
  do: 'open',
  market: 'ETH-PERP',
  side: 'long',
  size: { in: 'base', amount: '0.5' },
  kind: 'market',
  stop: '2900',
  target: 'none',
  ...over,
});
const deskBuy = (draft: string): OrderIntent => ({
  kind: 'place_order',
  symbol: 'ETH-PERP',
  side: 'buy',
  type: 'market',
  amount: '0.5',
  price: '3015',
  timeInForce: 'IOC',
  reduceOnly: false,
  clientOrderKey: `order:desk:eth:${draft}`,
  builderFee: null,
});
async function reviewed(tab: ReturnType<ReturnType<typeof world>['tab']>, draft: Draft = buy()): Promise<Reviewed> {
  const made = await tab.review(draft);
  if ('refused' in made) throw new Error(`${made.refused}: ${made.words}`);
  return made;
}

beforeEach(async () => {
  vi.useFakeTimers({ now: T0 });
  const { venueClientOrderId } = await import('@intafaced/venue-contracts');
  idOf = (key) => venueClientOrderId('sim', key);
  return () => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  };
});

describe('one confirmation is one order', () => {
  it('sends the order and its stop as one signed action, and says that it is protected', async () => {
    const w = world();
    const tab = w.tab();
    const made = await reviewed(tab);
    expect(made.words).toContain('Stop loss at 2,900');
    // Read after it filled: whoever tells of it needs no list from before the order.
    expect(await tab.send(made)).toMatchObject({ result: 'accepted', filled: '0.5', protected: true, left: { side: 'long', size: '0.5' } });
    expect([...w.held.values()]).toMatchObject([{ stop: '2900' }]);
    expect(w.state.submits).toBe(1);
  });

  it('sends one order for five presses, and for the same review pressed again later', async () => {
    const w = world();
    const tab = w.tab();
    const made = await reviewed(tab);
    const answers = await Promise.all(Array.from({ length: 5 }, () => tab.send(made)));
    answers.push(await tab.send(made));
    expect(new Set(answers.map((one) => JSON.stringify(one))).size).toBe(1);
    expect(w.state.submits).toBe(1);
  });

  it('sends one order when two tabs confirm at once, and when the second one confirms its older review', async () => {
    const w = world();
    const [a, b] = [w.tab(), w.tab()];
    const [one, two, three] = [await reviewed(a), await reviewed(b), await reviewed(b)];
    const results = (await Promise.all([a.send(one), b.send(two)])).map((answer) => answer.result).sort();
    expect(results).toEqual(['accepted', 'refused']);
    expect(await b.send(three)).toMatchObject({ result: 'refused', code: 'next.turn_passed' });
    expect(w.state.submits).toBe(1);
  });

  // Catches: an order without the time of its review, which our service then can't tell from one that is wanted twice.
  it('sends one order when two devices confirm the same at once, and another after a new review', async () => {
    const w = world();
    const [a, b] = [w.device(), w.device()];
    const [one, two] = [await reviewed(a), await reviewed(b)];
    const answers = await Promise.all([a.send(one), b.send(two)]);
    expect(answers.map((answer) => answer.result).sort()).toEqual(['accepted', 'refused']);
    expect(answers.find((answer) => answer.result === 'refused')).toMatchObject({ code: 'trade.venue_same_order_sent' });
    expect(w.held.size).toBe(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await b.send(await reviewed(b))).toMatchObject({ result: 'accepted' });
    expect(w.held.size).toBe(2);
  });

  // Catches: an order nobody sent that still holds its market, so that the next one, or a close, is refused for it.
  it('gives its market back when it is declined in the wallet, and keeps it while the exchange may have it', async () => {
    const w = world();
    const tab = w.tab();
    w.state.holdsMarket = true;
    w.state.declines = true;
    expect(await tab.send(await reviewed(tab))).toMatchObject({ result: 'refused' });
    w.state.declines = false;
    expect(await tab.send(await reviewed(tab))).toMatchObject({ result: 'accepted' });
    expect(w.venue.release).toHaveBeenCalledTimes(1);
    w.state.way = 'cut after';
    expect(await tab.send(await reviewed(tab, buy({ size: { in: 'base', amount: '0.2' } })))).toMatchObject({ result: 'unanswered' });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(w.venue.release).toHaveBeenCalledTimes(1);
  });

  it('sends nothing that no review made: a copy, a changed copy, an invented one', async () => {
    const w = world();
    const tab = w.tab();
    const made = await reviewed(tab);
    for (const forged of [{ ...made }, { ...made, id: 'invented' }, JSON.parse(JSON.stringify(made))] as Reviewed[])
      expect(await tab.send(forged)).toMatchObject({ result: 'refused', code: 'next.not_reviewed' });
    expect(() => ((made.draft as { stop: string }).stop = 'none')).toThrow();
    expect(w.state.submits).toBe(0);
  });

  it('sends what was reviewed, whatever the screen does to its draft afterwards', async () => {
    const w = world();
    const tab = w.tab();
    const draft = buy() as Extract<Draft, { do: 'open' }>;
    const made = await reviewed(tab, draft);
    Object.assign(draft, { side: 'short', stop: 'none' });
    expect(await tab.send(made)).toMatchObject({ result: 'accepted', protected: true });
    expect([...w.held.values()]).toMatchObject([{ intent: { side: 'buy', amount: '0.5' }, stop: '2900' }]);
  });
});

describe('an answer that is missing', () => {
  // Catches: "Trade again" after a lost answer, which is how one wish becomes two positions.
  it.each([
    ['cut before', 0, 'never reached the exchange'],
    ['cut after', 1, 'did reach the exchange'],
  ] as const)('%s: holds the market through a reload, then says what became of it', async (way, orders, words) => {
    const w = world();
    const tab = w.tab();
    w.state.way = way;
    w.state.settle = false;
    const made = await reviewed(tab);
    expect(await tab.send(made)).toMatchObject({ result: 'unanswered' });
    expect(await tab.send(made)).toMatchObject({ result: 'unanswered' });

    const reloaded = w.tab();
    const stop = startIn(reloaded);
    expect(reloaded.holds.read()).toMatchObject({ is: 'known', value: [{ market: 'ETH-PERP' }] });
    expect(await reloaded.review(buy())).toMatchObject({ refused: 'next.held' });
    // Time proves nothing: a week later nobody has answered, and the market is still held.
    await vi.advanceTimersByTimeAsync(30_000);
    vi.setSystemTime(T0 + 7 * 86_400_000);
    expect(await reloaded.review(buy())).toMatchObject({ refused: 'next.held' });

    w.state.settle = true;
    w.state.way = 'open';
    await vi.advanceTimersByTimeAsync(4_000);
    expect(reloaded.holds.read()).toMatchObject({ value: [] });
    expect(reloaded.told.read()).toMatchObject({
      value: [{ words: expect.stringContaining(words), ...(orders ? { whole: true } : { reached: false }) }],
    });
    expect(w.held.size).toBe(orders);
    expect(w.state.submits).toBe(1);
    stop();
  });

  // Catches: two orders of 2 January 2027 that the exchange had filled at once and showed seconds later. The screen said "no answer yet" of a trade that was
  // open, and after a minute that its stop was missing, because a list that lagged showed neither.
  it.each([12_000, 90_000])(
    'says what filled while the list of the exchange lags %s ms, sends nothing twice and ends with it',
    async (lag) => {
      const w = world();
      const tab = w.tab();
      const stop = startIn(tab);
      const made = await reviewed(tab);
      w.state.shownFrom = Date.now() + lag;
      w.state.saysFilled = true;
      const sent = tab.send(made);
      await vi.advanceTimersByTimeAsync(7_000);
      expect(await sent).toMatchObject({
        result: 'unanswered',
        words: "Bought 0.5 ETH at 3,000. The stop loss at 2,900 isn't confirmed yet: we are asking the exchange. Don't send it again.",
      });
      for (const one of [tab, w.tab()]) expect(await one.review(buy())).toMatchObject({ refused: 'next.held' });
      await vi.advanceTimersByTimeAsync(lag - 8_000);
      expect(tab.told.read()).toMatchObject({ value: [] });
      expect(tab.holds.read()).toMatchObject({ value: [{ market: 'ETH-PERP' }] });
      await vi.advanceTimersByTimeAsync(4_000);
      expect(tab.holds.read()).toMatchObject({ value: [] });
      expect(tab.told.read()).toMatchObject({ value: [{ whole: true, words: expect.stringContaining('bought 0.5 of 0.5 ETH at 3,000') }] });
      expect(w.state.submits).toBe(1);
      stop();
    },
  );

  // Catches: "We are asking the exchange" for days, about an order at an exchange that we took off (#19076).
  it('at an exchange that is gone: says that nobody can find out, and lets the market go without sending anything again', async () => {
    const w = world();
    const tab = w.tab();
    w.state.way = 'cut before';
    w.state.settle = false;
    expect(await tab.send(await reviewed(tab))).toMatchObject({ result: 'unanswered' });
    const reloaded = w.tab();
    const stop = startIn(reloaded);
    w.state.settle = true;
    w.state.former = true;
    w.state.way = 'open';
    await vi.advanceTimersByTimeAsync(4_000);
    expect(reloaded.holds.read()).toMatchObject({ value: [] });
    expect(reloaded.told.read()).toMatchObject({
      value: [{ reached: false, words: expect.stringContaining('went to an exchange we no longer trade on') }],
    });
    expect(w.state.submits).toBe(1);
    expect(await reloaded.review(buy())).not.toHaveProperty('refused');
    stop();
  });

  // Catches: `idempotency.in_progress` classified as `refused` and dropping the active hold, letting a duplicate order go out while the first request is still running.
  it('keeps the market held when our service says the same action is already in progress', async () => {
    const w = world();
    const tab = w.tab();
    w.state.holdsMarket = true;
    w.state.settle = false;
    w.venue.submit.mockResolvedValueOnce({
      ok: false as const,
      reason: 'refused' as const,
      code: 'idempotency.in_progress',
      message: 'already running',
    });
    const made = await reviewed(tab);
    expect(await tab.send(made)).toMatchObject({ result: 'unanswered', words: expect.stringContaining('no answer yet') });
    expect(tab.holds.read()).toMatchObject({ is: 'known', value: [{ market: 'ETH-PERP' }] });
    expect(w.venue.release).not.toHaveBeenCalled();
    expect(await tab.review(buy())).toMatchObject({ refused: 'next.held' });

    const reloaded = w.tab();
    const stop = startIn(reloaded);
    expect(reloaded.holds.read()).toMatchObject({ is: 'known', value: [{ market: 'ETH-PERP' }] });
    expect(await reloaded.review(buy())).toMatchObject({ refused: 'next.held' });
    w.state.settle = true;
    await vi.advanceTimersByTimeAsync(4_000);
    expect(reloaded.holds.read()).toMatchObject({ value: [] });
    stop();

    w.state.settle = false;
    w.venue.prepare.mockResolvedValueOnce({
      ok: false as const,
      reason: 'error' as const,
      code: 'idempotency.in_progress',
      message: 'already running',
    });
    const second = await reviewed(reloaded);
    expect(await reloaded.send(second)).toMatchObject({ result: 'unanswered', words: expect.stringContaining('no answer yet') });
    expect(reloaded.holds.read()).toMatchObject({ is: 'known', value: [{ market: 'ETH-PERP' }] });
    expect(w.venue.release).not.toHaveBeenCalled();
    expect(await reloaded.review(buy())).toMatchObject({ refused: 'next.held' });
  });

  it('stays held while the exchange itself is silent, and ends only when its own deadline for the signature is over', async () => {
    const w = world();
    const tab = w.tab();
    const stop = startIn(tab);
    w.state.way = 'exchange silent';
    expect(await tab.send(await reviewed(tab, buy({ size: { in: 'base', amount: '0.2' } })))).toMatchObject({ result: 'unanswered' });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(tab.holds.read()).toMatchObject({ value: [{ market: 'ETH-PERP' }] });
    vi.setSystemTime(T0 + 2 * 86_400_000 + 1_000);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(tab.holds.read()).toMatchObject({ value: [] });
    stop();
  });

  it('is shown as soon as the wallet is known, which after a reload is later than the page', async () => {
    const w = world();
    w.state.way = 'cut after';
    const first = w.tab();
    await first.send(await reviewed(first));
    vi.stubGlobal('window', new EventTarget());
    let owner: string | null = null;
    let known = () => {};
    const reloaded = w.tab({ acting: () => ({ owner }) as never, watchActing: (changed) => ((known = changed), () => undefined) });
    const stop = reloaded.start();
    expect(reloaded.holds.read()).toMatchObject({ value: [] });
    owner = OWNER;
    known();
    expect(reloaded.holds.read()).toMatchObject({ value: [{ market: 'ETH-PERP' }] });
    stop();
  });

  it('sends nothing when the browser can keep no note of it, or can no longer read its notes', async () => {
    const w = world();
    const tab = w.tab();
    const made = await reviewed(tab);
    w.state.storage = false;
    expect(await tab.send(made)).toMatchObject({ result: 'refused', code: 'next.no_memory' });
    w.state.storage = true;
    w.box.set(`if.venue.unanswered.${OWNER}.x`, '{"half":');
    expect(await tab.review(buy())).toMatchObject({ refused: 'next.no_memory' });
    expect(w.state.submits).toBe(0);
  });

  it('always answers: that nothing went out, or that nobody knows, when something here breaks', async () => {
    const w = world();
    const breaks = () => {
      throw new Error('broken');
    };
    const before = w.tab({ locks: { request: async () => breaks() } as never });
    expect(await before.send(await reviewed(before))).toMatchObject({ result: 'refused', code: 'next.failed' });
    expect(w.state.submits).toBe(0);
    const after = w.tab({ moved: breaks });
    expect(await after.send(await reviewed(after))).toMatchObject({ result: 'unanswered' });
    expect(w.state.submits).toBe(1);
  });

  // Catches: a page left open overnight, whose file for signing was gone after the night's updates: five orders in a row "went wrong", and nobody was told
  // that only a reload helps (the beta, 2 January 2027).
  it('says to reload when a part of the app is gone, sends nothing, and sends once when it is there again', async () => {
    for (const why of [
      'error loading dynamically imported module: https://x.test/assets/accounts-a.js',
      'Failed to fetch dynamically imported module: https://x.test/assets/accounts-a.js',
      'Importing a module script failed.',
    ]) {
      const w = world();
      const tab = w.tab();
      w.state.holdsMarket = true;
      w.state.gone = why;
      expect(await tab.send(await reviewed(tab))).toMatchObject({
        result: 'refused',
        code: 'next.not_loaded',
        words: expect.stringMatching(/nothing was sent\. Reload the page/),
      });
      expect(w.state.submits).toBe(0);
      expect(tab.holds.read()).toMatchObject({ value: [] });
      w.state.gone = null;
      expect(await tab.send(await reviewed(tab))).toMatchObject({ result: 'accepted' });
      expect(w.state.submits).toBe(1);
    }
  });
});

describe('one person on both fronts', () => {
  // Catches: an order lost on today's desk goes out a second time from the new front.
  it('holds an order that today’s desk lost, says once that it arrived, and only then takes another', async () => {
    const w = world();
    const tab = w.tab();
    w.state.way = 'cut after';
    expect(await w.desk().press('a')).toMatchObject({ kind: 'unknown' });
    w.state.way = 'open';
    expect(await tab.review(buy())).toMatchObject({ refused: 'next.held' });
    const stop = startIn(tab);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(tab.told.read()).toMatchObject({ value: [{ reached: true, words: expect.stringContaining('bought 0.5') }] });
    expect(await tab.review(buy())).toMatchObject({ refused: 'next.arrived' });
    expect(w.held.size).toBe(1);
    expect(await tab.review(buy())).toHaveProperty('words', expect.stringContaining('Buy 0.5'));
    stop();
  });

  // Catches: the next order refused with what the person has read already, or a double one because nobody had read it.
  it.each([
    ['at once', 0, false, 'next.arrived', 'told'],
    ['once it stood on the screen', 3_000, false, undefined, 'told'],
    ['while nobody sees the page', 3_000, true, 'next.arrived', 'told'],
    // Catches: a filtered receipt silencing a repeat-order warning. Both feeds return identical answers.
    ['while only a different receipt is on screen', 3_000, false, 'next.arrived', 'became'],
  ])('takes the next one after it said what became of the last: %s', async (_, wait, hidden, refused, feed) => {
    const w = world();
    const tab = w.tab();
    vi.stubGlobal('document', { hidden });
    const stop = startIn(tab);
    let news = 0;
    const leave = (feed === 'became' ? tab.became : tab.told).watch(() => (news += 1));
    w.state.way = 'cut after';
    expect(await tab.send(await reviewed(tab, buy({ size: { in: 'base', amount: '0.2' } })))).toMatchObject({ result: 'unanswered' });
    w.state.way = 'open';
    while (news === 0) await vi.advanceTimersByTimeAsync(100);
    await vi.advanceTimersByTimeAsync(wait);
    const next = await tab.review(buy());
    expect('refused' in next ? next.refused : undefined).toBe(refused);
    leave();
    stop();
    vi.unstubAllGlobals();
  });

  // Catches: the other way round, also after a reload of the page.
  it('leaves an order that the new front lost to today’s desk, which sends no second one', async () => {
    const w = world();
    const tab = w.tab();
    w.state.way = 'cut after';
    const made = await reviewed(tab);
    expect((await Promise.all([tab.send(made), tab.send(made), tab.send(made)])).map((one) => one.result)).toEqual(
      Array(3).fill('unanswered'),
    );
    w.state.settle = false;
    expect(await w.desk().press('a')).toMatchObject({ kind: 'refused', code: 'trade.venue_order_unanswered' });
    w.state.settle = true;
    expect(await w.desk().press('a')).toMatchObject({ kind: 'refused', code: 'trade.venue_order_arrived' });
    expect(w.held.size).toBe(1);
    expect(w.state.submits).toBe(1);
  });

  it('closes the whole position whatever has no answer: that can never do more than close it', async () => {
    const w = world();
    const tab = w.tab();
    w.state.way = 'cut after';
    await w.desk().press('a');
    w.state.way = 'open';
    const close = { do: 'close', market: 'ETH-PERP', kind: 'market' } as const;
    expect(await tab.review({ ...close, share: '0.5' })).toMatchObject({ refused: 'next.held' });
    expect(await tab.send(await reviewed(tab, { ...close, share: '1' }))).toMatchObject({ result: 'accepted' });
    expect(w.state.position).toBeNull();
  });
});

describe('what isn’t known', () => {
  it('is no zero, and no order rests on an account that couldn’t be read', async () => {
    const w = world();
    w.state.account = false;
    const tab = w.tab();
    expect(await tab.review(buy())).toMatchObject({ refused: 'next.account_unread' });
    expect(tab.preview(buy())).toMatchObject({
      before: { equity: null, free: null, marginUsed: null },
      after: { equity: null, free: null },
    });
  });

  // The planned setting change itself must not invalidate a deliberate order.
  it('accepts the reviewed leverage step once when the account stayed at its original setting', async () => {
    const w = world();
    const tab = w.tab();
    const made = await reviewed(tab, buy({ leverage: '10' }));
    expect(await tab.send(made)).toMatchObject({ result: 'accepted' });
    expect(w.state.submits).toBe(2);
    expect(w.state.position).toEqual({ side: 'long', size: '0.5' });
  });

  // Catches: the ticket says 1×, and an order that was kept to wait, a ladder or a typed line goes out at the 20× a fresh market is set to.
  it('sends a new trade that names no leverage at the one on the ticket, and one that adds at the leverage of its trade', async () => {
    const w = world();
    w.state.set = { leverageBps: 200_000, marginMode: 'cross' };
    const usual = vi.fn(() => ({ leverage: '1', marginMode: 'cross' as const }));
    const tab = w.tab({ usual });
    const made = await reviewed(tab, buy({ wait: 'kept' }));
    expect(made.words).toContain('ETH leverage changes to 1×, cross margin.');
    expect(made.words).not.toContain('20×');
    expect(tab.preview(buy()).margin).toBe(tab.preview(buy({ leverage: '1' })).margin);
    expect(tab.terms('ETH-PERP', buy())).toMatchObject({ leverageBps: 10_000, marginMode: 'cross' });
    expect(await tab.send(made)).toMatchObject({ result: 'accepted' });
    expect(w.state.set).toEqual({ leverageBps: 10_000, marginMode: 'cross' });
    // One that says its own is not touched, and one that adds keeps the leverage of the open trade.
    const other = world();
    expect((await reviewed(other.tab({ usual }), buy({ leverage: '7' }))).words).toContain('changes to 7×');
    other.state.position = { side: 'long', size: '1' };
    expect((await reviewed(other.tab({ usual }), buy())).words).not.toContain('changes to');
  });

  // Catches: a new order going out at another leverage or in a different margin mode since review.
  it.each([
    ['5', 100_000, 'cross'],
    [undefined, 100_000, 'cross'],
    ['5', 50_000, 'isolated'],
    ['10', 50_000, 'isolated'],
  ] as const)(
    'checks the reviewed leverage (%s) against %s bps and %s margin before signing',
    async (leverage, leverageBps, marginMode) => {
      const w = world();
      const tab = w.tab();
      const made = await reviewed(tab, buy(leverage ? { leverage } : {}));
      w.state.set = { leverageBps, marginMode };
      expect(await tab.send(made)).toMatchObject({ result: 'refused', code: 'next.account_changed' });
      expect(w.venue.prepare).not.toHaveBeenCalled();
      expect(w.state.submits).toBe(0);
    },
  );

  // Catches: a reversal would close and reopen on changed margin even while the market setting still has its old value.
  it('checks the position itself before closing it for a reversal', async () => {
    const w = world();
    w.state.position = { side: 'long', size: '1' };
    const tab = w.tab();
    const made = await reviewed(tab, { do: 'flip', market: 'ETH-PERP' });
    w.state.apart = true;
    expect(await tab.send(made)).toMatchObject({ result: 'refused', code: 'next.account_changed' });
    expect(w.venue.prepare).not.toHaveBeenCalled();
    expect(w.state.position).toEqual({ side: 'long', size: '1' });
    const close = await reviewed(tab, { do: 'close', market: 'ETH-PERP', kind: 'market', share: '1' });
    w.state.apart = false;
    expect(await tab.send(close)).toMatchObject({ result: 'accepted' });
    expect(w.state.position).toBeNull();
  });

  // Catches: the summary still answers but leverage goes unread after review. A full outage stops before the plan is checked.
  it('never opens on a margin it can no longer check', async () => {
    const w = world();
    const tab = w.tab();
    const made = await reviewed(tab);
    w.venue.leverage.mockResolvedValue({ ok: false, reason: 'error', message: 'No leverage.' });
    expect(await tab.send(made)).toMatchObject({
      result: 'refused',
      code: 'next.account_unread',
      words: expect.stringContaining('Nothing was sent.'),
    });
    expect(w.venue.prepare).not.toHaveBeenCalled();
    expect(w.state.submits).toBe(0);
  });

  // Catches: a person who pressed Confirm, reads that the exchange can't be reached, and can't tell whether the order went out.
  it('says that nothing was sent when the last look before sending gets no answer', async () => {
    const w = world();
    const tab = w.tab();
    const made = await reviewed(tab);
    w.state.reads = false;
    expect(await tab.send(made)).toMatchObject({ result: 'refused', words: expect.stringMatching(/\. Nothing was sent\.$/) });
    expect(w.state.submits).toBe(0);
  });

  // Catches: a long-lived setting read twice from the same browser cache, even after another device changed it.
  it.each(['open', 'flip', 'close'] as const)('asks for a new leverage read only when needed at confirm: %s', async (way) => {
    const w = world();
    if (way !== 'open') w.state.position = { side: 'long', size: '1' };
    const tab = w.tab();
    const made = await reviewed(
      tab,
      way === 'open'
        ? buy()
        : way === 'flip'
          ? { do: 'flip', market: 'ETH-PERP' }
          : { do: 'close', market: 'ETH-PERP', kind: 'market', share: '1' },
    );
    const checks = () => w.venue.leverage.mock.calls.filter((args: unknown[]) => args[4] === true);
    expect(checks()).toHaveLength(0);
    expect(await tab.send(made)).toMatchObject({ result: 'accepted' });
    expect(checks()).toHaveLength(way === 'close' ? 0 : 1);
  });

  // A reversal first closes the position. Nothing may leave until the opening side can be checked too.
  it.each(['review', 'confirm'])('keeps the trade when leverage cannot be read at %s', async (at) => {
    const w = world();
    w.state.position = { side: 'long', size: '1' };
    const tab = w.tab();
    const flip = { do: 'flip', market: 'ETH-PERP' } as const;
    const made = at === 'confirm' ? await reviewed(tab, flip) : null;
    w.venue.leverage.mockResolvedValue({ ok: false, reason: 'error', message: 'No leverage.' });
    if (made) expect(await tab.send(made)).toMatchObject({ result: 'refused', code: 'next.account_unread' });
    else expect(await tab.review(flip)).toMatchObject({ refused: 'next.account_unread' });
    expect(w.state.position).toEqual({ side: 'long', size: '1' });
    expect(w.venue.prepare).not.toHaveBeenCalled();
    expect(w.state.submits).toBe(0);
  });

  // The mark changes a cross trade's required margin while a person reads. A different position or an isolated transfer needs a new review.
  // Catches: "ETH isolated" that says "still being read" for good, because nobody asked for a market that no page looks at.
  it('reads how a market stands when somebody only names it', async () => {
    const tab = world().tab();
    expect(tab.seen('ETH-PERP')).toBeNull();
    expect(tab.leverage('ETH-PERP')).toBeNull();
    await vi.waitFor(() => expect(tab.leverage('ETH-PERP')).toMatchObject({ leverageBps: 50_000, marginMode: 'cross' }));
  });

  it('keeps a cross leverage review through ticks between reads and again before signing', async () => {
    const w = world();
    w.state.position = { side: 'long', size: '1' };
    w.state.aside = '1000';
    w.state.margin = '99.98';
    const tab = w.tab();
    const r = await reviewed(tab, { do: 'leverage', market: 'ETH-PERP', leverage: '10', marginMode: 'cross' });
    expect(r.preview.margin).toBe('-50');
    w.state.margin = '100.02';
    expect(await tab.send(r)).toMatchObject({ result: 'accepted' });
    expect(w.state.submits).toBe(1);
  });

  it.each([true, false])('requires review again after a change to the position (isolated: %s)', async (apart) => {
    const w = world();
    w.state.apart = apart;
    w.state.position = { side: 'long', size: '1' };
    w.state.aside = '1000';
    const tab = w.tab();
    const draft = { do: 'leverage', market: 'ETH-PERP', leverage: '10', marginMode: apart ? 'isolated' : 'cross' } as const;
    const r = await reviewed(tab, draft);
    if (apart) w.state.margin = '120';
    else w.state.position = { side: 'short', size: '1' };
    expect(await tab.send(r)).toMatchObject({ result: 'refused', code: 'next.account_changed' });
    expect(w.state.submits).toBe(0);
    if (apart) expect(await tab.review(draft)).toMatchObject({ refused: 'next.account_changed' });
  });

  // The venue's quote describes the position only. What a resting entry keeps is its own value at the leverage of now, so the review adds it. One
  // against the open trade closes a part of it first, and only the exchange knows what it then keeps.
  it.each([
    ['a trade and a bid that adds to it', true, 'buy', { free: '9250', marginUsed: '1150' }],
    ['a bid alone', false, 'buy', { free: '9200', marginUsed: '1200' }],
    ['a trade and more for sale than it holds', true, 'sell', { free: null, marginUsed: null }],
  ])('a leverage review counts what a resting entry keeps then: %s', async (_, hasPosition, side, then) => {
    const w = world();
    if (hasPosition) w.state.position = { side: 'long', size: '1' };
    w.state.aside = '1000';
    w.venue.openOrders.mockResolvedValue(
      ok({
        venueId: 'sim',
        asOf: new Date().toISOString(),
        value: [
          {
            venueOrderId: 'bid',
            venueClientOrderId: 'my-bid',
            symbol: 'ETH-PERP',
            side: side as 'buy',
            type: 'limit',
            timeInForce: 'GTC',
            price: '1000',
            amount: '2',
            filled: '0',
            remaining: '2',
            averagePrice: '0',
            status: 'open',
            locked: '400',
            lockedAsset: 'USDC',
            reduceOnly: false,
            trigger: null,
          },
        ],
      }),
    );
    const tab = w.tab();
    const { preview } = await reviewed(tab, { do: 'leverage', market: 'ETH-PERP', leverage: '10', marginMode: 'cross' });
    // It keeps 400 beside the margin of 1,000 at 5x, and 200 at 10x. The trade itself keeps 50 less.
    expect(preview.before.free).toBe('9000');
    expect(preview.after).toEqual({ equity: '10000', ...then });
    expect(preview.margin).toBe(hasPosition ? '-50' : '0');
    expect(w.state.submits).toBe(0);
  });

  // Catches: hiding a refused change behind a retry (#18016). Both replies are valid errors, but only one explains what to do first.
  it('returns the reason for a refused leverage change without a review to confirm', async () => {
    const w = world();
    w.state.apart = true;
    w.state.position = { side: 'long', size: '1' };
    const code = 'trade.venue.venue_rejected';
    const message = 'Add margin to this position first.';
    const refused = { ok: false, reason: 'error', code, message } as const;
    w.venue.leverageChange.mockResolvedValueOnce(refused);
    const result = await w.tab().review({ do: 'leverage', market: 'ETH-PERP', leverage: '3', marginMode: 'isolated' });
    expect(result).toEqual({ refused: code, words: message });
    expect(w.state.submits).toBe(0);
  });

  // A leverage change affects just one trade, and a venue may not publish the difference.
  it('keeps the rest of the account in a leverage review and leaves an unpublished change unknown', async () => {
    const w = world();
    w.state.position = { side: 'long', size: '1' };
    w.state.aside = '1000';
    const tab = w.tab();
    const draft = { do: 'leverage', market: 'ETH-PERP', leverage: '10', marginMode: 'cross' } as const;
    const { preview } = await reviewed(tab, draft);
    expect(preview.margin).toBe('-50');
    expect(preview.after).toEqual({ equity: '10000', free: '9050', marginUsed: '950' });
    w.venue.leverageChange.mockResolvedValueOnce({ ok: false, reason: 'error', message: 'No preview.' });
    expect(await tab.review(draft)).toMatchObject({ refused: 'next.leverage_unread' });
    const unsupported = { ok: false, reason: 'error', code: 'trade.venue.not_offered', message: 'No published change.' } as const;
    w.venue.leverageChange.mockResolvedValueOnce(unsupported);
    expect((await reviewed(tab, draft)).preview.after).toEqual({ equity: '10000', free: null, marginUsed: null });
  });

  // Catches: "Set aside $9.88" before and after a trade that closes whole: the review repeated the figures of now, so the person read that nothing comes free.
  it.each([
    ['1', '100', '0.05'],
    ['0.5', '50', '0.025'],
  ])('counts what comes free when %s of a trade closes', async (share, freed, spread) => {
    const w = world();
    w.state.aside = '1000';
    const tab = w.tab();
    await tab.send(await reviewed(tab));
    const { preview } = await reviewed(tab, { do: 'close', market: 'ETH-PERP', share, kind: 'market' });
    // It stands at 3,000 and is sold at 2,999.9: ten cents a coin come off beside the fee.
    const [fee, was] = [add(dec(preview.fee)!, dec(spread)!), dec(freed)!];
    const { equity, free, marginUsed } = preview.before;
    expect(dec(preview.fee)).toBeGreaterThan(0n);
    expect(preview.after).toEqual({
      equity: str(sub(dec(equity)!, fee)),
      free: str(sub(add(dec(free)!, was), fee)),
      marginUsed: str(sub(dec(marginUsed)!, was)),
    });
  });

  it('counts what comes free of a trade with its own margin', async () => {
    const w = world();
    w.state.aside = '1000';
    w.state.apart = true;
    const tab = w.tab();
    await tab.send(await reviewed(tab));
    const { preview } = await reviewed(tab, { do: 'close', market: 'ETH-PERP', share: '1', kind: 'market' });
    const { equity, free, marginUsed } = preview.before;
    const cost = add(dec(preview.fee)!, dec('0.05')!);
    expect(preview.after).toEqual({
      equity: str(sub(dec(equity)!, cost)),
      free: str(sub(add(dec(free)!, dec('100')!), cost)),
      marginUsed: str(sub(dec(marginUsed)!, dec('100')!)),
    });
  });

  it('is asked for: the account’s own fee, and what this size costs in the book', async () => {
    const { preview } = await reviewed(world().tab());
    // 0.25 at 3,000 and 0.25 at 3,001; 4.5 for the exchange and 1 for us in 10,000, of the worst price this order may reach
    expect(preview).toMatchObject({ price: '3000.5', slippage: '0.25', feeParts: { venue: '0.678375', platform: '0.15075' } });
    expect(preview.inAndOut).toEqual({ total: '1.95011', spread: '0.05', slippage: '0.25', fees: '1.65011' });
  });
});

describe('what a waiting order would do at its price', () => {
  // Catches: a waiting order sized or judged at today's price: more or less bought than it says, or a stop on the wrong side of it.
  it('is worked out at that price, and changes nothing about now', async () => {
    const tab = world().tab();
    await reviewed(tab);
    const dollars = buy({ size: { in: 'quote', amount: '510' }, stop: '1960' });
    // Sized at the worst price it may fill at, half a percent further, in steps of 0.01: 510 / 2,010 = 0.2537 and 510 / 3,015 = 0.1692.
    expect(tab.previewAt(dollars, 'ETH-PERP', '2000')).toMatchObject({ size: '0.25', problems: [] });
    expect(tab.preview(dollars)).toMatchObject({ size: '0.16' });
    const above = buy({ stop: '2100' });
    expect(tab.previewAt(above, 'ETH-PERP', '2000').problems).toMatchObject([{ field: 'stop', weight: 'stops' }]);
    expect(tab.preview(above).problems).toEqual([]);
  });
});

describe('what a review may not become', () => {
  it('is too old after half a minute', async () => {
    const w = world();
    const tab = w.tab();
    const made = await reviewed(tab);
    vi.setSystemTime(made.until);
    expect(await tab.send(made)).toMatchObject({ result: 'refused', code: 'next.review_old' });
    expect(w.state.submits).toBe(0);
  });

  it('is off when the price has eaten half of the way to its worst price, or the account changed', async () => {
    const w = world();
    const tab = w.tab();
    const made = await reviewed(tab);
    w.state.ask = '3009';
    expect(await tab.send(made)).toMatchObject({ result: 'refused', code: 'next.price_moved' });
    w.state.ask = '3000';
    const again = await reviewed(tab);
    w.state.position = { side: 'long', size: '1' };
    expect(await tab.send(again)).toMatchObject({ result: 'refused', code: 'next.account_changed' });
    expect(w.state.submits).toBe(0);
  });

  // Catches: an entry on the far side of the price reviewed as an order that waits there, or one that waited refused because its price came.
  it('says that a limit past the price goes through at once, and still sends one whose price came since the review', async () => {
    const w = world();
    const tab = w.tab();
    const limit = (price: string) => buy({ kind: 'limit', price });
    const passed = await reviewed(tab, limit('3100'));
    expect(passed.preview.problems).toMatchObject([
      {
        field: 'price',
        weight: 'warns',
        words: '3,100 is above the price, so this buys at once, at about 3,000. It doesn’t wait for 3,100.',
      },
    ]);
    const waits = await reviewed(tab, limit('2990'));
    expect(waits.preview.problems).toEqual([]);
    w.state.ask = '2989';
    expect(await tab.send(waits)).toMatchObject({ result: 'accepted' });
  });

  it('is never a market order on a price older than fifteen seconds', async () => {
    const w = world();
    w.state.askAt = 16_000;
    expect(await w.tab().review(buy())).toMatchObject({ refused: 'next.no_price' });
  });
});

// Catches: somebody's shared trade bought past the price at which it is still that trade, or sized as if it filled at a better one.
describe('a market order with a worst price of its own', () => {
  it('never gets worse than that price, and its size counts from there', async () => {
    const w = world();
    const tab = w.tab();
    const made = await reviewed(tab, buy({ price: '3005', size: { in: 'risk', amount: '25' } }));
    // From 3005 to 2900 it is 105, and 5.5 of 10,000 on both sides 3.24775: 25 pays for 0.23, and loses 24.8969825.
    expect(made.preview).toMatchObject({ worst: '3005', size: '0.23', ifStop: '-24.8969825' });
    expect(made.words).toContain('Buy 0.23 ETH at market, at no more than 3,005.');
    expect(await tab.send(made)).toMatchObject({ result: 'accepted' });
    expect([...w.held.values()].map(({ intent }) => [intent.type, intent.price, intent.amount])).toEqual([['market', '3005', '0.23']]);
  });

  it('never widens the usual bound', async () => {
    const tab = world().tab();
    expect((await reviewed(tab, buy({ price: '3100' }))).preview.worst).toBe('3015');
    expect((await reviewed(tab, buy({ side: 'short', stop: '3100', price: '2990' }))).preview.worst).toBe('2990');
  });

  it('is refused once the market is past it, and when it has gone half of the way since the review', async () => {
    const w = world();
    const tab = w.tab();
    const made = await reviewed(tab, buy({ price: '3005' }));
    w.state.ask = '3002.6';
    expect(await tab.send(made)).toMatchObject({ result: 'refused', code: 'next.price_moved' });
    w.state.ask = '3005.1';
    expect(await tab.review(buy({ price: '3005' }))).toMatchObject({
      refused: 'next.past_worst',
      words: 'ETH is at 3,005.1 now, past the worst price for this trade, 3,005.',
    });
    expect(await tab.review(buy({ side: 'short', stop: '3100', price: '3000' }))).toMatchObject({ refused: 'next.past_worst' });
    for (const price of ['0', 'abc', '3005.05']) expect(await tab.review(buy({ price }))).toHaveProperty('refused');
    expect(w.state.submits).toBe(0);
  });
});

describe('the stop its owner asked for', () => {
  it('never leaves without it: an exchange that takes no stop with the order gets no order', async () => {
    const w = world();
    w.state.exitsWithEntry = false;
    expect(await w.tab().review(buy())).toMatchObject({ refused: 'next.stop_not_together' });
    expect(w.state.submits).toBe(0);
  });

  it('says that fees are missing when nobody can say what this person pays', async () => {
    const w = world();
    w.venue.feeTier = vi.fn(async () => lost) as never;
    const { preview, words } = await reviewed(w.tab());
    expect(words).toContain('before fees');
    expect(words).not.toContain('fees included');
    expect(preview.ifStop).toBeNull();
    // what the move alone costs is still said, as that: 0.5 from 3015, the worst price it may get, to 2900
    expect(preview).toMatchObject({ size: '0.5', worst: '3015', bare: { stop: '-57.5', target: null } });
  });

  // Catches: a limit that somebody gets past, one that shuts the way out, and one that only warns and stops all the same.
  it('opens nothing under a rule of the own that holds, and closes and protects all the same', async () => {
    const w = world();
    const said = { loss: null as object | null, pause: null as object | null };
    const call = w.api.call.getMockImplementation()!;
    const answer = (data: object | null) => (data ? { ok: true, data } : { ok: false, reason: 'error', message: 'It could not be read.' });
    w.api.call.mockImplementation((async (record: { name: string }, input: never) =>
      record.name === 'trade.dailyLoss.get'
        ? answer(said.loss)
        : record.name === 'trade.coolDown.get'
          ? answer(said.pause)
          : call(record, input)) as never);
    const free = { active: null, today: null, cooling: null, held: null };
    const day = (mode: string, loss: string | null) => ({
      active: { mode, limit: '500' },
      today: { loss, reached: true, resetsAt: '2030-01-01T00:00:00.000Z' },
    });
    const refused = async () => {
      const made = await w.tab().review(buy());
      return 'refused' in made ? made.refused : (made.preview.problems.find((one) => one.field === 'account')?.weight ?? null);
    };
    Object.assign(said, { loss: free, pause: free });
    expect(await refused()).toBeNull();
    said.loss = day('advisory', '520');
    expect(await refused()).toBe('warns');
    said.loss = day('blocking', '320');
    expect(await refused()).toBe('trade.daily_loss_limit_reached');
    said.loss = null;
    expect(await refused()).toBe('warns');
    Object.assign(said, { loss: free, pause: { ...free, held: { until: '2030-01-01T00:00:00.000Z' } } });
    expect(await refused()).toBe('trade.trading_done');
    w.state.position = { side: 'long', size: '1' };
    expect(await w.tab().review({ do: 'close', market: 'ETH-PERP', share: '1', kind: 'market' })).toHaveProperty('preview');
    expect(await w.tab().review({ do: 'protect', market: 'ETH-PERP', stop: '2950', target: 'keep' })).toHaveProperty('preview');
  });

  // Catches: tightening a day limit shows Day limit reached in the footer while the cached ticket preview keeps Review enabled until the next poll.
  it('syncs preview immediately with a live blocking own rule and drops cached rule reads on rulesChanged', async () => {
    const w = world();
    let lossView: Record<string, unknown> = { active: null, pending: null, today: null };
    const baseCall = w.api.call.getMockImplementation()!;
    w.api.call.mockImplementation((async (record: { name: string }, input: never) =>
      record.name === 'trade.dailyLoss.get' ? ok(lossView) : baseCall(record, input)) as never);
    let liveRule: import('../../plug/rest').Rules['met'] = null;
    const tab = w.tab({ ownRule: () => liveRule });
    // Seed cached market facts while no limit is reached.
    tab.preview(buy());
    await vi.waitFor(() => expect(tab.preview(buy()).size).toBe('0.5'));
    expect(tab.preview(buy()).problems.some((one) => one.weight === 'stops')).toBe(false);

    // Tightening the day limit immediately stops opens in preview without waiting for a 4s poll, while close still passes.
    const reached = {
      rule: 'dayLoss' as const,
      holds: true,
      words: 'You lost $60.97 today. Your own limit is $50. New trades open again tomorrow 00:00.',
      until: Date.now() + 86_400_000,
    };
    liveRule = reached;
    expect(tab.preview(buy()).problems).toContainEqual(
      expect.objectContaining({ field: 'account', words: reached.words, weight: 'stops' }),
    );
    w.state.position = { side: 'long', size: '1' };
    expect(
      tab.preview({ do: 'close', market: 'ETH-PERP', share: '1', kind: 'market' }).problems.some((one) => one.words === reached.words),
    ).toBe(false);

    // An expired live hold never keeps blocking once its end has passed.
    liveRule = { ...reached, until: Date.now() - 1 };
    expect(tab.preview(buy()).problems.some((one) => one.words === reached.words)).toBe(false);

    // A null live rule never erases an authoritative blocking hold already present in facts.
    liveRule = null;
    lossView = {
      active: { mode: 'blocking', limit: '50' },
      pending: null,
      today: { loss: '60.97', reached: true, resetsAt: '2030-01-01T00:00:00.000Z' },
    };
    tab.rulesChanged();
    await vi.waitFor(() =>
      expect(tab.preview(buy()).problems).toContainEqual(
        expect.objectContaining({
          field: 'account',
          weight: 'stops',
          words: expect.stringContaining('Your own limit is 50 USDC.'),
        }),
      ),
    );
  });

  it('is refused where the exchange itself would close the trade before it, whatever our own sum says', async () => {
    const w = world();
    const end = (value: string) =>
      void (w.venue.preview = vi.fn(async () => ({
        ok: true,
        data: { venueId: 'sim', value: { perpetual: { liquidationPrice: { known: true, value } } }, asOf: new Date().toISOString() },
      })) as never);
    end('2950');
    expect(await w.tab().review(buy())).toMatchObject({
      refused: 'next.stop_past_liquidation',
      words: 'This trade would be liquidated near 2,950, before your stop loss can fill.',
    });
    end('2850');
    expect((await reviewed(w.tab())).preview.liquidation.after).toBe('2850');
    expect(w.state.submits).toBe(0);
  });

  it('says what the whole position makes at a stop that moves, with the fees in and out', async () => {
    const w = world();
    const tab = w.tab();
    await tab.send(await reviewed(tab));
    const draft = { do: 'protect', market: 'ETH-PERP', stop: '2950', target: 'keep' } as const;
    const { preview, words } = await reviewed(tab, draft);
    expect(words).toContain('Move the stop loss of your ETH long from 2,900 to 2,950.');
    expect(preview.ifStop).toBe('-26.63625');
    w.venue.feeTier = vi.fn(async () => lost) as never;
    expect((await reviewed(w.tab(), draft)).preview.ifStop).toBeNull();
  });

  it('opens nothing and closes nothing while the market only takes cancels', async () => {
    const w = world();
    const tab = w.tab();
    await tab.send(await reviewed(tab));
    w.market.status = 'cancel_only';
    const close = { do: 'close', market: 'ETH-PERP', share: '1', kind: 'market' } as const;
    for (const draft of [buy(), close]) expect(await tab.review(draft)).toMatchObject({ refused: 'next.market_cancel_only' });
  });

  // Catches: "ETH takes no new orders right now" as a last word, while only the prices of the practice exchange were away for some seconds.
  it('waits for fresh prices while the practice exchange hears none, and asks again by itself', async () => {
    const w = world();
    const tab = w.tab();
    await tab.send(await reviewed(tab));
    w.status.venue.practice = true;
    w.market.feed.value.state = 'stale';
    const close = { do: 'close', market: 'ETH-PERP', share: '1', kind: 'market' } as const;
    for (const draft of [buy(), close])
      expect(await tab.review(draft)).toEqual({ refused: 'next.prices_away', words: 'Waiting for fresh ETH prices.', again: true });
    expect(w.state.submits).toBe(1);
    w.market.feed.value.state = 'live';
    expect(await tab.review(close)).toMatchObject({ draft: close });
  });

  // Catches: a final check using the last review's market together with this press's price and position.
  it.each([
    ['stale', 'live', null],
    ['live', 'stale', 'next.prices_away'],
    ['live', 'cancel_only', 'next.market_cancel_only'],
    ['live', 'halted', 'next.market_halted'],
  ] as const)('checks the market at confirmation, from %s to %s, before permissions arrive', async (before, now, code) => {
    const w = world();
    w.status.venue.practice = true;
    // As on the wire, a change never rewrites the market the page read earlier.
    w.venue.markets.mockImplementation(async () =>
      ok({ venueId: 'sim', value: [structuredClone(w.market)], asOf: new Date().toISOString() }),
    );
    const tab = w.tab();
    await tab.send(await reviewed(tab));
    const close = { do: 'close', market: 'ETH-PERP', share: '1', kind: 'market' } as const;
    const made = await reviewed(tab, close);
    if (before === 'stale') {
      w.market.feed.value.state = 'stale';
      expect(await tab.review(close)).toMatchObject({ refused: 'next.prices_away' });
    }
    w.market.feed.value.state = now === 'stale' ? 'stale' : 'live';
    w.market.status = now === 'halted' || now === 'cancel_only' ? now : 'open';
    let release!: () => void;
    const later = new Promise<void>((resolve) => (release = resolve));
    w.venue.protectionAgent.mockImplementationOnce(async () => {
      await later;
      return ok({ approved: true });
    });
    const closes = () => w.venue.prepare.mock.calls.filter(([{ intent }]) => intent.kind === 'place_order' && intent.reduceOnly);
    // Update the figures on the page too, while the review still stands.
    await vi.advanceTimersByTimeAsync(10_000);
    const sent = tab.send(made);
    await vi.advanceTimersByTimeAsync(1);
    expect(closes()).toHaveLength(code ? 0 : 1);
    expect(tab.seen(close.market)?.market).toMatchObject({
      makerFeeBps: { known: true, value: '1.5' },
      takerFeeBps: { known: true, value: '4.5' },
    });
    w.market.feed.value.state = 'live';
    w.market.status = 'open';
    release();
    expect(await sent).toMatchObject(code ? { result: 'refused', code } : { result: 'accepted' });
    expect(closes()).toHaveLength(code ? 0 : 1);
    if (code) expect(w.state.submits).toBe(1);
  });

  it.each([
    [{ stop: '3100' }, 'trade.protection_wrong_side'],
    [{ stop: '2900.05' }, 'trade.exit.off_step'],
    [{ size: { in: 'base', amount: '0.505' } }, 'next.size_step'],
    [{ size: { in: 'quote', amount: '5' } }, 'trade.below_min_notional'],
    [{ size: { in: 'risk', amount: '2' }, stop: '2999' }, 'next.fees_eat_risk'],
    [{ when: '3100' }, 'next.not_here'],
    [{ closesOnly: true }, 'next.not_here'],
    [{ size: { in: 'free', amount: '1.1' } }, 'next.size_share'],
    [{ size: { in: 'free', amount: '0' } }, 'next.size_share'],
  ] as const)('refuses %j with %s', async (over, code) => {
    expect(
      await world()
        .tab()
        .review(buy(over as never)),
    ).toMatchObject({ refused: code, words: expect.stringMatching(/\.$/) });
  });

  // Catches: a share worked out again at the moment of sending, so that another size goes out than the one that was confirmed.
  it('sends exactly the size that the review of a share said', async () => {
    const w = world();
    const tab = w.tab();
    const made = await reviewed(tab, buy({ size: { in: 'free', amount: '0.25' } }));
    w.state.ask = '3002';
    expect(await tab.send(made)).toMatchObject({ result: 'accepted' });
    expect([...w.held.values()]).toMatchObject([{ intent: { amount: made.preview.size }, stop: '2900' }]);
    expect(made.words).toContain(`Buy ${made.preview.size} ETH`);
  });

  it('passes on what our service refuses, in its words', async () => {
    const w = world();
    w.state.preview = { code: 'identity.account_frozen', message: 'your account is frozen' };
    expect(await w.tab().review(buy())).toEqual({ refused: 'identity.account_frozen', words: 'Your account is frozen.' });
  });
});

describe('a close', () => {
  it('goes out although nothing can be read any more: it can only make the position smaller', async () => {
    const w = world();
    const tab = w.tab();
    await tab.send(await reviewed(tab));
    await tab.review({ do: 'close', market: 'ETH-PERP', share: '0.5', kind: 'market' });
    w.state.reads = false;
    const made = await reviewed(tab, { do: 'close', market: 'ETH-PERP', share: '0.5', kind: 'market' });
    expect(made.words).toContain("can't be read right now");
    expect(await tab.send(made)).toMatchObject({ result: 'accepted' });
    expect([...w.held.values()].at(-1)).toMatchObject({ intent: { reduceOnly: true, side: 'sell', amount: '0.25' } });
  });

  // Catches: a stop left behind, because the exchange still showed the position at the first look.
  it.each(['cancel', 'keep'] as const)('takes its stop with it when the exchange is slow to show that it closed (%s)', async (orders) => {
    const w = world();
    const tab = w.tab();
    await tab.send(await reviewed(tab));
    const made = await reviewed(tab, { do: 'close', market: 'ETH-PERP', share: '1', kind: 'market', orders });
    w.state.slow = 2;
    const sent = tab.send(made);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await sent).toMatchObject({ result: 'accepted' });
    expect(w.venue.prepare.mock.calls.map(([asked]) => asked.intent.kind)).toEqual(['place_orders', 'place_order', 'cancel_orders']);
  });
});

// Catches: "accepted" over an order that the exchange refused, because the leverage before it was taken.
it('never calls an order accepted that was refused, and tells what went through before it', async () => {
  const w = world();
  const tab = w.tab();
  w.state.noOrders = true;
  const answer = await tab.send(await reviewed(tab, buy({ leverage: '10' })));
  expect(answer).toMatchObject({ result: 'refused', words: expect.stringMatching(/^Not today.*did go through.*Set ETH leverage to 10×/) });
  expect(w.state.submits).toBe(2);
  expect(w.state.position).toBeNull();
});

// Catches: "nothing was sent" over a press whose first step had already changed the account, because the file of the next step was gone.
it('never says that nothing was sent when a file is missing after a step went through (money)', async () => {
  const w = world();
  const tab = w.tab();
  w.state.goneAfter = { submits: 1, why: 'error loading dynamically imported module: https://x.test/assets/accounts-a.js' };
  const answer = await tab.send(await reviewed(tab, buy({ leverage: '10' })));
  expect(w.state.submits).toBe(1);
  expect(answer).toMatchObject({
    result: 'refused',
    code: 'next.broke_part_way',
    words: expect.stringMatching(/the rest wasn’t sent.*did go through.*Set ETH leverage to 10×/),
  });
  expect(JSON.stringify(answer)).not.toMatch(/nothing was sent/i);
});

describe('the margin an order names', () => {
  const sent = (w: ReturnType<typeof world>) => w.venue.prepare.mock.calls.map(([asked]) => asked.intent);

  // Catches: an order reviewed as isolated that goes out on the shared margin of the account, because only the leverage was compared.
  it.each(['5', undefined])('is set before the order goes, also at the leverage that stands there already (%s)', async (leverage) => {
    const w = world();
    const tab = w.tab();
    const made = await reviewed(tab, buy({ marginMode: 'isolated', ...(leverage ? { leverage } : {}) }));
    expect(made.words).toMatch(/^Buy .* ETH leverage changes to 5×, isolated margin\.$/);
    expect(await tab.send(made)).toMatchObject({ result: 'accepted' });
    expect(sent(w).map(({ kind }) => kind)).toEqual(['update_leverage', 'place_orders']);
    expect(sent(w)[0]).toMatchObject({ symbol: 'ETH-PERP', leverageBps: 50_000, marginMode: 'isolated' });
  });

  it('changes nothing where the market is set that way, and sends both where both differ', async () => {
    const w = world();
    const tab = w.tab();
    const same = await reviewed(tab, buy({ leverage: '5', marginMode: 'cross' }));
    expect(same.words).toMatch(/^Buy .* ETH leverage stays at 5×, cross margin\.$/);
    const both = await reviewed(tab, buy({ leverage: '3', marginMode: 'isolated' }));
    expect(both.words).toMatch(/^Buy .* ETH leverage changes to 3×, isolated margin\.$/);
  });

  // Catches: a review that leaves out the leverage or the margin because the order changes neither.
  it('is said with the leverage where the draft names neither, and sends no change of it', async () => {
    const w = world();
    w.state.set = { leverageBps: 200_000, marginMode: 'cross' };
    const tab = w.tab();
    const made = await reviewed(tab);
    expect(made.words).toMatch(/^Buy .* ETH leverage stays at 20×, cross margin\.$/);
    expect(await tab.send(made)).toMatchObject({ result: 'accepted' });
    expect(sent(w).map(({ kind }) => kind)).toEqual(['place_orders']);
  });
  it('is said to be unread where the exchange gives none, and never made up', async () => {
    const w = world();
    w.venue.leverage.mockResolvedValue(ok({ venueId: 'sim', value: null, asOf: new Date().toISOString() }) as never);
    expect((await reviewed(w.tab())).words).toMatch(/ ETH leverage can't be read right now\.$/);
  });

  // Catches: a review that says "5× cross" and an order that goes out isolated, because another tab changed the market in between.
  it('sends nothing when the market was set differently after the review', async () => {
    const w = world();
    const tab = w.tab();
    const made = await reviewed(tab, buy({ leverage: '5', marginMode: 'cross' }));
    w.state.set = { leverageBps: 50_000, marginMode: 'isolated' };
    expect(await tab.send(made)).toMatchObject({ result: 'refused', code: 'next.account_changed' });
    expect(w.state.submits).toBe(0);
  });

  // Catches: a leverage that nobody named and that another device changed, or one that can't be read, passing as if it still stood there.
  it('holds an order that names none to what stood there at its review', async () => {
    const w = world();
    const tab = w.tab();
    const made = await reviewed(tab);
    w.state.set = { leverageBps: 200_000, marginMode: 'cross' };
    expect(await tab.send(made)).toMatchObject({ result: 'refused', code: 'next.account_changed' });
    expect(w.state.submits).toBe(0);
  });
  it.each([buy(), buy({ leverage: '3', marginMode: 'isolated' })])(
    'never takes a setting that is not there for one that still stands',
    async (draft) => {
      const w = world();
      const tab = w.tab();
      const made = await reviewed(tab, draft);
      w.venue.leverage.mockResolvedValue(ok({ venueId: 'sim', value: null, asOf: new Date().toISOString() }) as never);
      expect(await tab.send(made)).toMatchObject({ result: 'refused', code: 'next.leverage_unread' });
      expect(w.state.submits).toBe(0);
    },
  );

  // Catches: an order that goes out on the old margin, because the exchange said yes to the change and it doesn't stand there.
  it('sends the order only once the exchange itself shows the new setting', async () => {
    const w = world();
    const tab = w.tab();
    const made = await reviewed(tab, buy({ leverage: '3', marginMode: 'isolated' }));
    w.state.setSlow = true;
    const sent = tab.send(made);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await sent).toMatchObject({
      result: 'refused',
      code: 'next.leverage_unsure',
      words: expect.stringContaining("We can't see yet that ETH is set to 3×, isolated margin. Your order has not been sent."),
    });
    expect(w.venue.prepare.mock.calls.map(([asked]) => asked.intent.kind)).toEqual(['update_leverage']);
    expect(w.state.position).toBeNull();
  });

  // Catches: an add that goes out under a liquidation price that money put in or taken out has moved since. A close never waits for that.
  it('reviews an add again when the money behind an isolated position changed, and still closes it', async () => {
    const w = world();
    w.state.apart = true;
    w.state.set = { leverageBps: 50_000, marginMode: 'isolated' };
    w.state.position = { side: 'long', size: '1' };
    w.state.aside = '1000';
    const tab = w.tab();
    const add = await reviewed(tab, buy({ leverage: '5', marginMode: 'isolated' }));
    const close = await reviewed(tab, { do: 'close', market: 'ETH-PERP', share: '1', kind: 'market' });
    w.state.margin = '100.000001';
    expect(await tab.send(add)).toMatchObject({ result: 'refused', code: 'next.account_changed' });
    expect(w.state.submits).toBe(0);
    expect(await tab.send(close)).toMatchObject({ result: 'accepted' });
  });

  it('is refused while a position with the other one is open, and taken with its own', async () => {
    const w = world();
    w.state.position = { side: 'long', size: '1' };
    w.state.aside = '1000';
    const tab = w.tab();
    expect(await tab.review(buy({ leverage: '5', marginMode: 'isolated' }))).toEqual({
      refused: 'next.margin_mode_open',
      words: 'Isolated or cross can only be changed while you have nothing open in ETH.',
    });
    expect((await reviewed(tab, buy({ leverage: '5', marginMode: 'cross' }))).words).toMatch(/ ETH leverage stays at 5×, cross margin\.$/);
  });

  it('is refused where the market doesn’t take it', async () => {
    const w = world();
    w.state.modes = ['isolated'];
    expect(await w.tab().review(buy({ leverage: '5', marginMode: 'cross' }))).toEqual({
      refused: 'next.margin_mode',
      words: "ETH doesn't offer cross margin.",
    });
  });

  it('is what the figures beside the order are counted with', async () => {
    const tab = world().tab();
    await reviewed(tab);
    expect(tab.terms('ETH-PERP', buy({ leverage: '3', marginMode: 'isolated' }))).toMatchObject({
      leverageBps: 30_000,
      marginMode: 'isolated',
    });
    expect(tab.terms('ETH-PERP', buy())).toMatchObject({ leverageBps: 50_000, marginMode: 'cross' });
  });
});

// The invariant: whatever is pressed, in whatever tab, with the way back cut at random, the exchange never holds more
// orders than there were reviews that somebody confirmed and that weren't refused.
it('never makes more orders than confirmed reviews, in 40 random evenings', async () => {
  let seed = 7;
  const dice = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n;
  for (let evening = 0; evening < 40; evening += 1) {
    const w = world();
    let tabs = [w.tab(), w.tab()];
    let maybe = 0;
    for (let press = 0; press < 8; press += 1) {
      w.state.way = (['open', 'cut before', 'cut after', 'exchange silent'] as const)[dice(4)]!;
      w.state.settle = dice(3) > 0;
      if (dice(3) === 0) {
        // Today's desk presses in between, with an order of its own.
        const { kind } = await w.desk().press(`${evening}-${press}`);
        if (kind !== 'refused') maybe += 1;
        continue;
      }
      const tab = tabs[dice(2)]!;
      const made = await tab.review(
        dice(4) === 0 && w.state.position ? { do: 'close', market: 'ETH-PERP', share: '1', kind: 'market' } : buy(),
      );
      if ('refused' in made) {
        const stop = startIn(tab);
        await vi.advanceTimersByTimeAsync(4_000);
        stop();
        continue;
      }
      const sends = await Promise.all([tab.send(made), tab.send(made), tabs[dice(2)]!.send(made)]);
      if (sends[0]!.result !== 'refused') maybe += 1;
      if (dice(3) === 0) tabs = [w.tab(), w.tab()];
    }
    expect(w.held.size, `evening ${evening}`).toBeLessThanOrEqual(maybe);
    for (const one of w.held.values())
      if (!one.intent.reduceOnly && !one.id.startsWith('order:desk')) expect(one.stop, `evening ${evening}`).toBe('2900');
  }
});

function startIn(tab: ReturnType<ReturnType<typeof world>['tab']>) {
  vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined });
  return tab.start();
}
