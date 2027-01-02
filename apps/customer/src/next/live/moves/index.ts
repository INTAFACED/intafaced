/** What moves money, joined to the services behind it. Each part works on what is handed to it and reads nothing by itself. */
import { slippageLimit, venueApi } from '../../../features/trade/plain';
import type { VenueMarket } from '../../../features/trade/venue-api';
import { venueConvertApi, type ConvertPair } from '../../../features/trade/venue-convert-api';
import { reloadAllVenueReads } from '../../../features/trade/venue/venue-reads';
import { capOf, slipOf, type OwnSlips } from '../../base/slippage';
import type { Dec, Draft, Holding, Live, Preview, Problem } from '../../plug';
import type { Behind } from '../../plug/spend';
import { ALLOW, type Allow, type Offered, type createAccess } from '../access';
import * as account from '../account';
import { standing } from '../act';
import * as market from '../market';
import { PRICE_LIVES_MS } from '../orders/facts';
import { ourWayOut } from '../orders/so-far';
import { oursOn } from '../our-fee';
import { feeFirst, feeWords, refusedAs, type Refusal } from '../orders/words';
import { dec, ZERO } from '../../../data/decimal';
import { api, listing, read, userId, type Reading } from '../services';
import { derive, has, perObject, type Answer, type Get, type Store } from '../store';
import { createCoinStops, type CoinNow } from './coin-stops';
import { createCoins } from './coins';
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

/** Every order that is looked at asks it, also those of futures, and each asked the whole list. */
const coinsIn = perObject((listed: readonly VenueMarket[]) => new Set(listed.flatMap((one) => (one.kind === 'spot' ? [one.symbol] : []))));
const why = <T>(one: Answer<T>): string => ('why' in one ? one.why : 'Your balance is still being read.');

function around(pair: ConvertPair, side: CoinSide, ownBps: string | null, slip: Dec | null): Around {
  const best = bestNow(pair.symbol).data as null | {
    value: { symbol: string; bid: string | null; ask: string | null };
    slippageCapBps?: { known: boolean; value?: string };
  };
  const row = listing.read().data?.value.find((one) => one.symbol === pair.symbol);
  const most = best?.slippageCapBps?.known ? (best.slippageCapBps.value ?? null) : null;
  const cap = capOf(slip, most);
  return {
    bid: best?.value.bid ?? null,
    ask: best?.value.ask ?? null,
    limit: best && cap ? slippageLimit(side, best.value, cap, pair.tickSize) : null,
    ...slipOf(cap, most),
    depth: market.depth(pair.symbol),
    venueBps: coinFee(row, own().tier),
    ownBps,
  };
}

export function createMoves({
  payday,
  feels,
  access,
  asksThem,
  makesRoom,
  offer,
  turnedDown,
  isFrozen,
  changed,
  waiting,
  holdings,
  slips,
}: {
  /** The person's own largest slippage, as the browser has it this moment. */
  readonly slips: () => OwnSlips;
  readonly payday?: import('../../plug/payday.ts').PaydayGuard;
  /** What the open trades feel when so much leaves trading. Null: nobody can tell yet. */
  readonly feels?: (out: Dec) => Behind | null;
  readonly access: ReturnType<typeof createAccess>;
  /** Their wallet is one they brought, and asks them about each thing it signs. */
  readonly asksThem: () => boolean;
  readonly makesRoom?: (what: Offered) => string;
  readonly offer: (what: Offered) => NonNullable<Problem['next']>;
  /** Why it didn't come when it was last asked for. */
  readonly turnedDown: (what: Offered) => string | null;
  /** Whether their account is known to be frozen this moment. */
  readonly isFrozen: () => boolean;
  /** Something may have been written into the memory of what was sent: whoever shows it looks again. */
  readonly changed: () => void;
  readonly waiting: (draft: Draft) => Preview;
  /** What each coin cost is told there. */
  readonly holdings: Live<readonly Holding[]>;
}) {
  const isCoin = (symbol: string): boolean => {
    const listed = listing.read().data?.value;
    return listed ? coinsIn(listed).has(symbol) : !symbol.endsWith('-PERP');
  };
  const permissions = () => {
    const now = access.now.read();
    const { owner } = access.acting();
    if (!owner) return { missing: [], unread: [] };
    return 'value' in now && now.value.wallet === owner ? now.value : null;
  };
  /** The most of our fee they agreed to. A coin is sold at that while we ask more, so only who never agreed to any is asked for a yes first. */
  const most = () => {
    const { owner } = access.acting();
    return owner ? access.feeMost(owner) : null;
  };
  const lacksFor = (what: Allow): boolean => what !== 'fee' || (dec(most()) ?? ZERO) <= ZERO;
  const coins = createCoins({
    slips,
    convert: () => venueConvertApi(api.read()),
    venue: () => venueApi(api.read()),
    status: access.status,
    acting: access.acting,
    missing: () => permissions()?.missing.flatMap(({ what }) => (lacksFor(what) ? [what] : [])) ?? null,
    unread: () => permissions()?.unread ?? null,
    mayTrade: access.mayTrade,
    isFrozen,
    frozenNow: access.frozenNow,
    asksThem,
    ...(makesRoom ? { makesRoom } : {}),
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
      around(pair, side, own) {
        const [up, agreed] = [access.status(), most() ?? undefined];
        const ours = up && (ourWayOut({ status: up, feeAgreed: lacksFor('fee') ? undefined : agreed }, 'sale') ?? '0');
        return around(pair, side, ours, own);
      },
      isCoin,
    },
  });
  const may = (get: Get, what: 'stops' | 'fee'): boolean | null => {
    const now = get(access.now);
    if (!('value' in now) || now.value.wallet !== access.acting().owner) return null;
    if (now.value.missing.some((one) => one.what === what && lacksFor(what))) return false;
    return now.value.unsure ? null : true;
  };
  const readOf = coinRead(holdings, may, most);
  const reads = new Map<string, () => ReturnType<typeof readOf>>();
  const readNow = (symbol: string) => {
    let one = reads.get(symbol);
    if (!one) reads.set(symbol, (one = whileAsked(derive((get) => readOf(get, symbol)))));
    return one();
  };
  const stops = createCoinStops({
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
            : `${ALLOW.stops} The same step accepts our fee. ${feeWords(access.status())}`;
      return { words: turnedDown(what) ?? words + (makesRoom?.(what) ?? ''), next: offer(what) };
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
        agreed: (dec(oursOn(up, 'sale')) ?? ZERO) <= ZERO ? true : fee?.ok ? (dec(fee.data.value) ?? ZERO) > ZERO : null,
        feeAgreed: fee?.ok ? fee.data.value : undefined,
        fee: coinFee(row, own().tier),
      });
    },
  });
  return {
    coins,
    stops,
    owned: createOwned(holdings),
    sending: joinSending({
      ...(payday ? { payday } : {}),
      ...(feels ? { feels } : {}),
      acting: access.acting,
      status: access.status,
      whileAsked,
    }),
  };
}
