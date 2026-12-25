/** The lists behind a person's money, each from the service that keeps it: the exchange, the networks their wallet uses, and Spending. */
import { BANK_OWN_MOVES_LIST } from '@intafaced/contracts/bank-own-moves-procedures';
import type { ExplorerAddressTxsPage } from '@intafaced/contracts/indexer-procedures';
import { formatUnits } from 'viem';
import { APP_CHAIN_ID, createExplorerApi, createVenueAccountApi, nativeCurrency, networkLabel } from '../../../features/protocol/plain';
import type { VenueFill, VenueFundingPayment } from '../../../features/trade/venue-api';
import type { ApiResult } from '../../../shared/api';
import type { Time } from '../../plug';
import * as account from '../account';
import { answered, api, owner, read, userId, venueSays } from '../services';
import { all, derive, has, kept, LOADING, perKey, type Answer, type Get, type Store } from '../store';
import { movedOf, namedIn, type Apart, type Arrived, type Cost, type Departed, type Moved, type Passed } from './moved';
import { names } from './named';
import type { Names } from './names';
import { credits, intoSpending, mine, spending, takenName } from './reads';

const BEGINNING = new Date(0).toISOString();
/** Years of trades are many pages, so the whole list is read again seldom. The last week of it comes in by a read of its own. */
const LONG_MS = 600_000;
const AGAIN_MS = 15_000;

/** A list the exchange doesn't keep is an empty one: nothing of that kind can have happened there. */
const orNone = async <T>(
  asked: Promise<ApiResult<{ value: readonly T[]; asOf: string }>>,
): Promise<ApiResult<{ value: T[]; asOf: string }>> => {
  const now = await asked;
  const none = !now.ok && /not_offered/.test(`${now.code ?? ''} ${now.message}`);
  if (none) return { ok: true, data: { value: [], asOf: new Date().toISOString() } };
  return now.ok ? { ok: true, data: { value: [...now.data.value], asOf: now.data.asOf } } : now;
};
/** From the first day on. */
const allFills = account.own<VenueFill[]>(
  (one) => `next-fills-all:${one}`,
  (from, one, signal) => orNone(from.fills(one, BEGINNING, signal, { origins: 'true' })),
  LONG_MS,
  AGAIN_MS,
);
/** Its read is asked for again by itself when older funding came to our service. */
export const everyFundingKey = (one: string): string => `next-funding-all:${one}`;
const allFunding = account.own<VenueFundingPayment[]>(
  everyFundingKey,
  (from, one, signal) => orNone(from.fundingPayments(one, BEGINNING, signal)),
  LONG_MS,
  AGAIN_MS,
);
const departed = account.own<Departed[]>(
  (one) => `next-departures:${one}`,
  (from, one, signal) => orNone(from.departures(one, signal)),
  15_000,
);
const apart = account.own<Apart[]>(
  (one) => `next-own-moves:${one}`,
  (from, one, signal) => orNone(from.ownMoves(one, signal)),
  15_000,
);
const arrived = account.own<Arrived[]>(
  (one) => `next-arrived:${one}`,
  async (from, one, signal) => {
    const now = await from.arrivals(one, signal);
    if (now.ok || !/not_offered/.test(`${now.code ?? ''} ${now.message}`)) return now;
    // an exchange without that list still says which deposits it credited
    const landed = await orNone(createVenueAccountApi(api.read()).deposits(one, signal));
    if (!landed.ok) return landed;
    const value = landed.data.value.flatMap((d): Arrived[] =>
      d.status === 'credited'
        ? [{ arrivalId: `deposit:${d.txHash}`, kind: 'deposit', asset: d.asset, amount: d.amount, arrivedAt: d.seenAt }]
        : [],
    );
    return { ok: true, data: { value, asOf: landed.data.asOf } };
  },
  15_000,
);
/** Also what the total counts as on its way (`index.ts`): read twice, one of the two knew of a move ten seconds before the other. */
export const landings = account.own(
  (one) => `next-landings:${one}`,
  (_from, one, signal) => orNone(createVenueAccountApi(api.read()).deposits(one, signal)),
  15_000,
);
export const left = account.own(
  (one) => `next-left:${one}`,
  (_from, one, signal) => orNone(createVenueAccountApi(api.read()).withdrawals(one, signal)),
  15_000,
);

// ---------------------------------------------------------------- the wallet

export interface Passage {
  readonly network: string;
  readonly chainId: number;
  /** From when on everything that moved there is listed. Null: nobody reads this network, so what moved there isn't known. */
  readonly from: Time | null;
  /** The coins that are looked for there. Null: all of them. */
  readonly coins: readonly string[] | null;
  readonly rows: readonly Passed[];
  /** What each transaction of the wallet's own cost, as far as the network's list says it. */
  readonly costs: readonly Cost[];
}
const PAGES = 10;
type Row = ExplorerAddressTxsPage['rows'][number];

const low = (value: string | null | undefined) => (value ?? '').toLowerCase();
const unitsOf = (amount: string, decimals: number) =>
  formatUnits(BigInt(amount), decimals)
    .replace(/(\.\d*?)0+$/, '$1')
    .replace(/\.$/, '');
/** What it cost the wallet. Nothing where somebody else sent it, or where the list doesn't know. */
export const costOf = (row: Row, network: string, native: { symbol: string; decimals: number } | null): Cost[] =>
  !native || !row.fee || row.fee === '0'
    ? []
    : [
        {
          hash: low(row.hash),
          at: row.timestamp * 1000,
          network,
          asset: native.symbol,
          amount: unitsOf(row.fee, native.decimals),
          failed: row.status !== 'success',
        },
      ];
/** One transaction as the coins it moved. `sure`: the contracts whose name is proven, under the exchange's name for them. */
export function passedOf(
  row: Row,
  network: string,
  native: { symbol: string; decimals: number } | null,
  sure: { readonly has: ReadonlySet<string>; readonly name: string },
): Passed[] {
  const base = { hash: low(row.hash), at: row.timestamp * 1000, network, failed: row.status !== 'success', link: null };
  const known = (token: string) => sure.has.has(low(token));
  return [
    ...row.transfers.flatMap((one, k): Passed[] =>
      one.direction === 'self' || one.token.decimals === null
        ? []
        : [
            {
              ...base,
              id: `wallet:${base.hash}:${k}`,
              asset: known(one.token.address)
                ? sure.name
                : (one.token.symbol ?? `${one.token.address.slice(0, 6)}…${one.token.address.slice(-4)}`),
              amount: unitsOf(one.amount, one.token.decimals),
              way: one.direction,
              with: low(one.direction === 'in' ? one.from : one.to),
              sure: known(one.token.address),
            },
          ],
    ),
    ...row.native.flatMap((one, k): Passed[] =>
      one.direction === 'self' || !native
        ? []
        : [
            {
              ...base,
              id: `wallet:${base.hash}:native:${k}`,
              asset: native.symbol,
              amount: unitsOf(one.amount, native.decimals),
              way: one.direction,
              with: low(one.direction === 'in' ? one.from : one.to),
              sure: true,
            },
          ],
    ),
  ];
}

const passageOn = perKey((key) => {
  const [chain = '', address = '', dollar = '', ...tokens] = key.split(' ');
  const chainId = Number(chain);
  return read<{ value: Passage; asOf: string }>(
    `next-passage:${key}`,
    async (signal) => {
      const explorer = createExplorerApi(api.read());
      const { name } = networkLabel(chainId);
      const coin = nativeCurrency(chainId);
      const rows: Row[] = [];
      let cursor: ExplorerAddressTxsPage['nextCursor'] = null;
      let last: ExplorerAddressTxsPage | null = null;
      for (let page = 0; page < PAGES && (page === 0 || cursor); page++) {
        const now = await explorer.addressTxs(chainId, address, signal, cursor ?? undefined);
        if (!now.ok) return now;
        rows.push(...now.data.rows);
        [cursor, last] = [now.data.nextCursor, now.data];
      }
      // a page that is still to come hides everything older than the last row
      const reach = cursor ? (rows.at(-1)?.timestamp ?? 0) * 1000 : (last?.coverage?.since ?? 0) * 1000;
      const sure = { has: new Set(tokens), name: dollar };
      return {
        ok: true,
        data: {
          value: {
            network: name,
            chainId,
            from: last === null || last.asOfHeight === null ? null : reach,
            coins: last?.coverage?.tokens ?? null,
            rows: rows.flatMap((row) => passedOf(row, name, coin, sure)),
            costs: rows.flatMap((row) => costOf(row, name, coin)),
          },
          asOf: last?.asOf ?? new Date().toISOString(),
        },
      };
    },
    20_000,
  );
});
/** What moved in and out of the person's wallet, on each network it uses. */
export function passages(get: Get): { name: string; chainId: number; now: Answer<Passage> }[] {
  const [user, { address }, says] = [get(userId), get(owner), get(venueSays)];
  if (user === null || address === null) return [];
  // without it nothing says which coin is a dollar, nor which address is the exchange's own
  if (!has(says)) return [{ name: networkLabel(APP_CHAIN_ID).name, chainId: APP_CHAIN_ID, now: says }];
  const up = says.value;
  return [...new Set([up?.chainId ?? APP_CHAIN_ID, APP_CHAIN_ID])].map((chainId) => {
    const sure = [
      ...(up?.deposit?.chainId === chainId ? [up.deposit.token] : []),
      ...(up?.withdrawalNetworks ?? []).filter((one) => one.chainId === chainId).map((one) => one.token),
    ];
    const key = [chainId, address, takenName(up?.deposit), ...new Set(sure.map(low))].join(' ');
    return { name: networkLabel(chainId).name, chainId, now: answered(get(passageOn(key))) };
  });
}

// ---------------------------------------------------------------- Spending

const ownMoves = mine('money-own-moves', (signal) => api.read().call(BANK_OWN_MOVES_LIST, { limit: 100 }, { signal }), 15_000);

/** Where money is on its way and what came or left last, without the long lists of trades. Every list has to answer: otherwise "nothing is on its way" isn't known. */
export const passing: Store<Answer<readonly Moved[]>> = derive((get) => {
  const { address } = get(owner);
  const none = { value: null, at: Date.now() };
  const [own, till, filled] = spending(get) === null ? [none, none, none] : [ownMoves(get), intoSpending(get), credits(get)];
  const called = names(get);
  return all([arrived(get), landings(get), left(get), departed(get), own, till, filled], (came, coming, went, sent, bank, into, seen) =>
    namedIn(
      movedOf({
        address: low(address),
        fills: [],
        funding: [],
        arrivals: came,
        landings: coming,
        left: went,
        departed: sent,
        apart: [],
        passed: [],
        own: bank ?? [],
        door: null,
        till: into?.address ?? null,
        credits: seen ?? [],
      }),
      called,
    ),
  );
});

// ---------------------------------------------------------------- all of them

export interface Listed {
  readonly moved: readonly Moved[];
  readonly fills: readonly VenueFill[];
  readonly funding: readonly VenueFundingPayment[];
  readonly passages: readonly Passage[];
  /** The lists that couldn't be read, by name. */
  /** `came`: only what was paid in is missing, so what each day made is still known. `chainId`: the one network of the wallet it is about. */
  readonly gaps: readonly {
    readonly of: 'trading' | 'wallet' | 'spending';
    readonly words: string;
    readonly came?: true;
    readonly chainId?: number;
  }[];
}
const NONE: readonly never[] = [];
/** The whole list, with what the read of its last week says of the same rows. */
const newest = <T>(id: (one: T) => string) =>
  kept(({ all, fresh }: { all: readonly T[]; fresh: readonly T[] }) => [
    ...new Map([...all, ...fresh].map((one) => [id(one), one])).values(),
  ]);
const newestFills = newest<VenueFill>((one) => one.fillId);
const newestFunding = newest<VenueFundingPayment>((one) => one.paymentId);
const inWallet = kept((all: readonly (readonly Passed[])[]) => all.flat());
const paidThere = kept((all: readonly (readonly Cost[])[]) => all.flat());
const everyMove = kept(movedOf);
const named = kept(({ moved, called }: { moved: readonly Moved[]; called: Names }) => namedIn(moved, called));

/** The exchange's own lists, each as it was read last. */
export const tradingReads = (get: Get): readonly Answer<unknown>[] =>
  [allFills, allFunding, arrived, departed, apart].map((one) => one(get));

/** Everything that happened, from every list that answers. While one is still being read, the whole is. */
export const listed: Store<Answer<Listed>> = derive((get) => {
  const { address } = get(owner);
  const whole = allFills(get);
  if (address === null) return has(whole) ? LOADING : whole;
  const gaps: Listed['gaps'][number][] = [];
  let [waits, at, late] = [false, Infinity, false];
  const take = <T>(one: Answer<T>, of: Listed['gaps'][number]['of'], words: string, more?: { came?: true; chainId?: number }): T | null => {
    if (has(one)) {
      [at, late] = [Math.min(at, one.at), late || one.late === true];
      return one.value;
    }
    if (one.missing === 'loading') waits = true;
    else gaps.push({ of, words, ...more });
    return null;
  };
  const trading = 'at the exchange couldn’t be read';
  const [fills, paid] = [take(whole, 'trading', `Your trades ${trading}`), take(allFunding(get), 'trading', `Your funding ${trading}`)];
  const came = take(arrived(get), 'trading', `Your deposits ${trading}`, { came: true });
  const coming = take(landings(get), 'trading', `Deposits on their way ${trading}`, { came: true });
  const went = take(left(get), 'trading', `Your withdrawals ${trading}`);
  const sent = take(departed(get), 'trading', `What you sent ${trading}`);
  const beside = take(apart(get), 'trading', `What you moved to and from sub-accounts and vaults ${trading}`);
  const passed = passages(get).flatMap(
    ({ name, chainId, now }) => take(now, 'wallet', `What moved in your wallet on ${name} couldn’t be read`, { chainId }) ?? [],
  );
  const bank = spending(get) !== null;
  // without it a payment into Spending would read as money sent to a stranger
  const into = bank ? take(intoSpending(get), 'spending', 'Where Spending takes money in couldn’t be read') : null;
  const filled = bank ? credits(get) : null;
  const own = !bank ? NONE : take(ownMoves(get), 'spending', 'What moved between Spending and your wallet couldn’t be read');
  if (waits) return LOADING;
  const says = get(venueSays);
  const [week, weekPaid] = [account.readFills(get), account.funding(get)];
  const traded = newestFills({ all: fills ?? NONE, fresh: has(week) ? week.value : NONE });
  const funding = newestFunding({ all: paid ?? NONE, fresh: has(weekPaid) ? weekPaid.value : NONE });
  const moved = everyMove({
    address: address.toLowerCase(),
    fills: traded,
    funding,
    arrivals: came ?? NONE,
    landings: coming ?? NONE,
    left: went ?? NONE,
    departed: sent ?? NONE,
    apart: beside ?? NONE,
    passed: inWallet(passed.map((one) => one.rows)),
    costs: paidThere(passed.map((one) => one.costs)),
    own: own ?? NONE,
    door: has(says) ? (says.value?.deposit?.address ?? null) : null,
    till: into?.address ?? null,
    credits: filled && has(filled) ? filled.value : NONE,
  });
  return {
    value: { moved: named({ moved, called: names(get) }), fills: traded, funding, passages: passed, gaps },
    at: Number.isFinite(at) ? at : Date.now(),
    ...(late ? { late } : {}),
  };
});
