/** What moves money, joined to the services behind it. Each part works on what is handed to it and reads nothing by itself. */
import { slippageLimit, venueApi } from '../../../features/trade/plain';
import { venueConvertApi, type ConvertPair } from '../../../features/trade/venue-convert-api';
import { reloadAllVenueReads } from '../../../features/trade/venue/venue-reads';
import type { Draft, Holding, Live, Outcome, Preview, Problem, Refused, Reviewed, SwapAsk, Underway } from '../../plug';
import { ALLOW, type Offered, type createAccess } from '../access';
import * as account from '../account';
import { standing } from '../act';
import * as market from '../market';
import { PRICE_LIVES_MS } from '../orders/facts';
import { feeFirst, feeWords, refusedAs, type Refusal } from '../orders/words';
import { compare, dec, ZERO } from '../../../data/decimal';
import { api, listing, read, userId, type Reading } from '../services';
import { derive, has, type Answer, type Get, type Store } from '../store';
import type { CoinNow, createCoinStops } from './coin-stops';
import type { createCoins } from './coins';
import { sidesOf, type Around, type CoinSide, type Have } from './coin-figures';
import { coinFee, coinRead, costOf, createOwned, nowOf, tier, totalOf } from './owned';
import { joinSending } from './sending';

const PAIRS_MS = 30_000;
const ASKED_MS = 30_000;

/**
 * What a figure on a screen rests on is read for as long as somebody keeps asking for it, and half a minute longer. Asking again on
 * every key press starts nothing new.
 */
function whileAsked<T>(store: Store<T>): () => T {
  let ends: ReturnType<typeof setTimeout> | undefined;
  let stop: (() => void) | null = null;
  return () => {
    stop ??= store.watch(() => undefined);
    clearTimeout(ends);
    ends = setTimeout(() => {
      stop?.();
      stop = null;
    }, ASKED_MS);
    return store.read();
  };
}

const pairsRead = (user: string) =>
  read(
    `next-coin-pairs:${user}`,
    async (signal) => {
      const now = await venueConvertApi(api.read()).pairs(signal);
      return now.ok ? { ok: true as const, data: { value: now.data, asOf: new Date().toISOString() } } : now;
    },
    PAIRS_MS,
    undefined,
    5_000,
  );
const pairsNow = whileAsked(
  derive((get) => {
    const user = get(userId);
    return user === null ? null : get(pairsRead(user));
  }),
);
const own = whileAsked(derive((get) => ({ balances: account.balances(get), mode: account.mode(get), tier: tier(get) })));
const bests = new Map<string, () => Reading<{ value: { bid: string | null; ask: string | null } }>>();
const bestNow = (symbol: string) => {
  let one = bests.get(symbol);
  if (!one) bests.set(symbol, (one = whileAsked(market.best(symbol)) as never));
  return one();
};

const why = <T>(one: Answer<T>): string => ('why' in one ? one.why : 'Your balance is still being read.');

function around(pair: ConvertPair, side: CoinSide, ownBps: string | null): Around {
  const best = bestNow(pair.symbol).data as null | {
    value: { symbol: string; bid: string | null; ask: string | null };
    slippageCapBps?: { known: boolean; value?: string };
  };
  const row = listing.read().data?.value.find((one) => one.symbol === pair.symbol);
  const cap = best?.slippageCapBps;
  return {
    bid: best?.value.bid ?? null,
    ask: best?.value.ask ?? null,
    limit: best && cap?.known && cap.value ? slippageLimit(side, best.value, cap.value, pair.tickSize) : null,
    depth: market.depth(pair.symbol),
    venueBps: coinFee(row, own().tier),
    ownBps,
  };
}

export function createMoves({
  access,
  asksThem,
  offer,
  turnedDown,
  changed,
  waiting,
  holdings,
}: {
  readonly access: ReturnType<typeof createAccess>;
  /** Their wallet is one they brought, and asks them about each thing it signs. */
  readonly asksThem: () => boolean;
  readonly offer: (what: Offered) => NonNullable<Problem['next']>;
  /** Why it didn't come when it was last asked for. */
  readonly turnedDown: (what: Offered) => string | null;
  /** Something may have been written into the memory of what was sent: whoever shows it looks again. */
  readonly changed: () => void;
  readonly waiting: (draft: Draft) => Preview;
  /** What each coin cost is told there. */
  readonly holdings: Live<readonly Holding[]>;
}) {
  const isCoin = (symbol: string): boolean => {
    const listed = listing.read().data?.value;
    return listed ? listed.some((one) => one.symbol === symbol && one.kind === 'spot') : !symbol.endsWith('-PERP');
  };
  const permissions = () => {
    const now = access.now.read();
    const { owner } = access.acting();
    if (!owner) return { missing: [], unread: [] };
    return 'value' in now && now.value.wallet === owner ? now.value : null;
  };
  const EMPTY_COIN_PREVIEW: Preview = {
    problems: [{ field: 'market', words: 'Reading the market.', weight: 'stops', reading: true }],
    size: null,
    value: null,
    margin: null,
    price: null,
    slippage: null,
    worst: null,
    fee: null,
    liquidation: { before: null, after: null },
    ifStop: null,
    ifTarget: null,
    before: { equity: null, free: null, marginUsed: null },
    after: { equity: null, free: null, marginUsed: null },
  };
  let coinsInst: ReturnType<typeof createCoins> | null = null;
  let coinsPending: Promise<ReturnType<typeof createCoins>> | null = null;
  const loadCoins = (): Promise<ReturnType<typeof createCoins>> => {
    if (coinsInst) return Promise.resolve(coinsInst);
    return (coinsPending ??= import('./coins').then(({ createCoins }) => {
      coinsInst = createCoins({
        convert: () => venueConvertApi(api.read()),
        venue: () => venueApi(api.read()),
        status: access.status,
        acting: access.acting,
        missing: () => permissions()?.missing.map((one) => one.what) ?? null,
        unread: () => permissions()?.unread ?? null,
        mayTrade: access.mayTrade,
        asksThem,
        offer,
        turnedDown,
        standing,
        noted: changed,
        waiting,
        moved: reloadAllVenueReads,
        async have(owner, pair): Promise<Have | Refusal> {
          const from = venueApi(api.read());
          const [balances, now] = await Promise.all([from.balances(owner), from.accountMode(owner)]);
          if (!balances.ok) return refusedAs(balances);
          return now.ok ? sidesOf(balances.data.value, now.data.value, pair) : refusedAs(now);
        },
        glance: {
          limited(from, to) {
            const row = listing
              .read()
              .data?.value.find(
                (m) =>
                  m.kind === 'spot' &&
                  m.listing?.routing === 'show' &&
                  !m.listing.delisted &&
                  ((m.baseAsset === from && m.quoteAsset === to) || (m.baseAsset === to && m.quoteAsset === from)),
              );
            if (!row || (row.status !== 'limit_only' && row.status !== 'cancel_only')) return null;
            return {
              status: row.status,
              pricesAway: row.feed.known && row.feed.value.state === 'stale',
              pair: {
                symbol: row.symbol,
                base: row.baseAsset,
                quote: row.quoteAsset,
                tickSize: row.tickSize,
                lotSize: row.lotSize,
                minOrderNotional: row.minOrderNotional ?? null,
                maxPerConvert: row.maxOrderNotional ? { asset: row.quoteAsset, amount: row.maxOrderNotional } : null,
              },
            };
          },
          pairs() {
            const now = pairsNow();
            if (now === null) return { why: 'Sign in to buy.' };
            return (
              now.data?.value ?? { why: now.failure ? 'What can be bought can’t be read right now.' : 'Still reading what can be bought.' }
            );
          },
          have(pair) {
            const now = own();
            if (!has(now.balances)) return { why: why(now.balances) };
            return has(now.mode) ? sidesOf(now.balances.value, now.mode.value, pair) : { why: why(now.mode) };
          },
          around: (pair, side) => around(pair, side, access.status() ? (access.status()?.builder?.feeBps ?? '0') : null),
          isCoin,
        },
      });
      return coinsInst;
    }));
  };
  const isCoinDraft = (draft: Draft): boolean =>
    (draft.do === 'open' || draft.do === 'close') &&
    isCoin(draft.market) &&
    (draft.kind === 'market' || (draft.do === 'open' && draft.when !== undefined));
  const coins = {
    isMine: (draft: Draft): boolean => (coinsInst ? coinsInst.isMine(draft) : isCoinDraft(draft)),
    made: (reviewed: Reviewed): boolean => (coinsInst ? coinsInst.made(reviewed) : false),
    swap: (ask: SwapAsk) => {
      if (coinsInst) return coinsInst.swap(ask);
      void loadCoins().catch(() => undefined);
      return {
        problems: [{ field: 'market' as const, words: 'Still reading what can be bought.', weight: 'stops' as const, reading: true as const }],
        gets: null,
        rate: null,
        fee: null,
        feeLabel: null,
        slippage: null,
        worst: null,
        have: null,
        draft: null,
      };
    },
    preview: (draft: Draft): Preview => {
      if (coinsInst) return coinsInst.preview(draft);
      void loadCoins().catch(() => undefined);
      return EMPTY_COIN_PREVIEW;
    },
    review: (draft: Draft): Promise<Reviewed | Refused> => loadCoins().then((m) => m.review(draft)),
    send: (reviewed: Reviewed): Promise<Outcome> => loadCoins().then((m) => m.send(reviewed)),
  };
  const may = (get: Get, what: 'stops' | 'fee'): boolean | null => {
    const now = get(access.now);
    if (!('value' in now) || now.value.wallet !== access.acting().owner) return null;
    if (now.value.missing.some((one) => one.what === what)) return false;
    return now.value.unsure ? null : true;
  };
  const readOf = coinRead(holdings, may);
  const reads = new Map<string, () => ReturnType<typeof readOf>>();
  const readNow = (symbol: string) => {
    let one = reads.get(symbol);
    if (!one) reads.set(symbol, (one = whileAsked(derive((get) => readOf(get, symbol)))));
    return one();
  };
  let stopsInst: ReturnType<typeof createCoinStops> | null = null;
  let stopsPending: Promise<ReturnType<typeof createCoinStops>> | null = null;
  const loadStops = (): Promise<ReturnType<typeof createCoinStops>> => {
    if (stopsInst) return Promise.resolve(stopsInst);
    return (stopsPending ??= import('./coin-stops').then(({ createCoinStops }) => {
      stopsInst = createCoinStops({
        venue: () => venueApi(api.read()),
        acting: access.acting,
        isCoin,
        standing,
        allow: (what) => {
          const fee = feeFirst(access.status()).words;
          const words =
            what === 'fee'
              ? fee
              : what === 'stops'
                ? ALLOW.stops
                : `${ALLOW.stops} The same step agrees to our fee. ${feeWords(access.status())}`;
          return { words: turnedDown(what) ?? words, next: offer(what) };
        },
        moved: reloadAllVenueReads,
        glance(symbol) {
          const now = readNow(symbol);
          return 'why' in now ? now : nowOf(now.row, now.up, { ...now.read, bid: bestNow(symbol).data?.value.bid ?? null });
        },
        async fresh(owner, symbol): Promise<CoinNow | Refusal> {
          const row = listing.read().data?.value.find((one) => one.symbol === symbol);
          if (!row) return { refused: 'next.no_coin', words: 'This coin can’t be sold here right now.' };
          const from = venueApi(api.read());
          const up = access.status();
          const [balances, how, rows, agent, best, open, fee] = await Promise.all([
            from.balances(owner),
            from.accountMode(owner),
            from.spotOrders(owner),
            from.spotAgent(owner),
            from.bestPrices(symbol),
            from.openOrders(owner),
            up?.builder ? from.builderFeeApproval(owner) : null,
          ]);
          for (const one of [balances, how, rows, agent, best]) if (!one.ok) return refusedAs(one);
          if (!balances.ok || !how.ok || !rows.ok || !agent.ok || !best.ok)
            return { refused: 'next.unread', words: 'It can’t be read right now.' };
          const held = holdings.read();
          const mine = 'value' in held ? held.value.find((one) => one.where === 'trading' && one.asset === row.baseAsset) : undefined;
          return nowOf(row, up, {
            has: totalOf(balances.data.value, how.data.value, row.baseAsset),
            bid: Date.now() - Date.parse(best.data.asOf) > PRICE_LIVES_MS ? null : best.data.value.bid,
            cost: costOf(mine),
            stops: rows.data.orders,
            orders: open.ok ? open.data.value : null,
            allowed: agent.data.approved,
            agreed: !up?.builder ? true : fee?.ok ? compare(dec(fee.data.value) ?? ZERO, dec(up.builder.feeBps) ?? ZERO) >= 0 : null,
            fee: coinFee(row, own().tier),
          });
        },
      });
      return stopsInst;
    }));
  };
  const stops = {
    isMine: (draft: Draft): boolean => (stopsInst ? stopsInst.isMine(draft) : draft.do === 'protect' && isCoin(draft.market)),
    made: (reviewed: Reviewed): boolean => (stopsInst ? stopsInst.made(reviewed) : false),
    preview: (draft: Draft): Preview => {
      if (stopsInst) return stopsInst.preview(draft);
      void loadStops().catch(() => undefined);
      return EMPTY_COIN_PREVIEW;
    },
    review: (draft: Draft): Promise<Reviewed | Refused> => loadStops().then((m) => m.review(draft)),
    send: (reviewed: Reviewed, underway?: Underway): Promise<Outcome> => loadStops().then((m) => m.send(reviewed, underway)),
  };
  return {
    coins,
    stops,
    owned: createOwned(holdings),
    sending: joinSending({ acting: access.acting, status: access.status, whileAsked }),
  };
}
