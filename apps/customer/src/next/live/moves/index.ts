/** What moves money, joined to the services behind it. Each part works on what is handed to it and reads nothing by itself. */
import { marketFeeRate } from '@intafaced/venue-contracts';
import { dec, decOrNull, ZERO } from '../../../data/decimal';
import { slippageLimit, venueApi, type VenueApi } from '../../../features/trade/plain';
import { venueConvertApi, type ConvertPair } from '../../../features/trade/venue-convert-api';
import { reloadAllVenueReads } from '../../../features/trade/venue/venue-reads';
import type { Problem } from '../../plug';
import type { Allow, createAccess } from '../access';
import * as account from '../account';
import { standing } from '../act';
import * as market from '../market';
import { refusedAs, type Refusal } from '../orders/words';
import { api, listing, read, userId, type Reading } from '../services';
import { derive, has, type Answer, type Store } from '../store';
import { createCoins } from './coins';
import type { Around, CoinSide, Have } from './coin-figures';
import { joinSending } from './sending';

const PAIRS_MS = 30_000;
const TIER_MS = 300_000;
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
const mode = account.own(
  (one) => `next-account-mode:${one}`,
  (from, one, signal) => from.accountMode(one, signal),
);
/** The same read, under the same name, as the one the account's own figures use. */
const tier = account.own(
  (one) => `next-fee-tier:${one}`,
  (from, one, signal) => from.feeTier(one, signal),
  TIER_MS,
);
type Balances = Parameters<typeof sidesOf>[0];
const own = whileAsked(derive((get) => ({ balances: account.balances(get), mode: mode(get), tier: tier(get) })));
const bests = new Map<string, () => Reading<{ value: { bid: string | null; ask: string | null } }>>();
const bestNow = (symbol: string) => {
  let one = bests.get(symbol);
  if (!one) bests.set(symbol, (one = whileAsked(market.best(symbol)) as never));
  return one();
};

/**
 * Where the exchange keeps two sides apart, only dollars on the side for coins can buy one. What isn't on a list that was read is none.
 */
export function sidesOf(
  balances: Extract<Awaited<ReturnType<VenueApi['balances']>>, { ok: true }>['data']['value'],
  now: Pick<Extract<Awaited<ReturnType<VenueApi['accountMode']>>, { ok: true }>['data']['value'], 'mode' | 'spot' | 'perps'>,
  { base, quote }: Pick<ConvertPair, 'base' | 'quote'>,
): Have {
  const free = (rows: Balances | null, asset: string) => dec(rows?.find((one) => one.asset === asset)?.free) ?? ZERO;
  if (now.mode !== 'standard') return { dollars: free(balances, quote), coin: free(balances, base), aside: ZERO };
  const coins = now.spot ?? balances;
  return {
    dollars: free(coins, quote),
    coin: free(coins, base),
    aside: now.perps ? free(now.perps, quote) : free(balances, `${quote}-PERP`),
  };
}

const why = <T>(one: Answer<T>): string => ('why' in one ? one.why : 'Your balance is still being read.');

function around(pair: ConvertPair, side: CoinSide, ownBps: string | null): Around {
  const best = bestNow(pair.symbol).data as null | {
    value: { symbol: string; bid: string | null; ask: string | null };
    slippageCapBps?: { known: boolean; value?: string };
  };
  const row = listing.read().data?.value.find((one) => one.symbol === pair.symbol);
  const mine = own().tier;
  const spot = has(mine) ? mine.value.account?.spot.takerFeeBps : undefined;
  const terms = row?.feeTerms;
  const charged =
    spot?.known && terms?.known
      ? marketFeeRate(
          { known: true, value: dec(spot.value)! },
          { known: true, value: { feeTimes: dec(terms.value.feeTimes)!, rebateTimes: dec(terms.value.rebateTimes)! } },
        )
      : null;
  const rate = row?.takerFeeBps.known
    ? row.takerFeeBps.value
    : charged
      ? decOrNull(charged.known ? charged.value : null)
      : spot?.known && !terms
        ? spot.value
        : null;
  const cap = best?.slippageCapBps;
  return {
    bid: best?.value.bid ?? null,
    ask: best?.value.ask ?? null,
    limit: best && cap?.known && cap.value ? slippageLimit(side, best.value, cap.value, pair.tickSize) : null,
    depth: market.depth(pair.symbol),
    venueBps: rate,
    ownBps,
  };
}

export function createMoves({
  access,
  offer,
  changed,
}: {
  readonly access: ReturnType<typeof createAccess>;
  readonly offer: (what: Allow) => NonNullable<Problem['next']>;
  /** Something may have been written into the memory of what was sent: whoever shows it looks again. */
  readonly changed: () => void;
}) {
  const coins = createCoins({
    convert: () => venueConvertApi(api.read()),
    venue: () => venueApi(api.read()),
    status: access.status,
    acting: access.acting,
    missing: () => {
      const now = access.now.read();
      return 'value' in now && now.value.wallet === access.acting().owner ? now.value.missing.map((one) => one.what) : [];
    },
    offer,
    standing,
    noted: changed,
    moved: reloadAllVenueReads,
    async have(owner, pair): Promise<Have | Refusal> {
      const from = venueApi(api.read());
      const [balances, now] = await Promise.all([from.balances(owner), from.accountMode(owner)]);
      if (!balances.ok) return refusedAs(balances);
      return now.ok ? sidesOf(balances.data.value, now.data.value, pair) : refusedAs(now);
    },
    glance: {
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
      isCoin(symbol) {
        const listed = listing.read().data?.value;
        return listed ? listed.some((one) => one.symbol === symbol && one.kind === 'spot') : !symbol.endsWith('-PERP');
      },
    },
  });
  return { coins, sending: joinSending({ acting: access.acting, status: access.status, whileAsked }) };
}
