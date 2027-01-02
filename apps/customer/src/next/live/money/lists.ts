/** The lists behind a person's money, each from the service that keeps it: the exchange, the networks their wallet uses, and Spending. */
import { BANK_OWN_MOVES_LIST } from '@intafaced/contracts/bank-own-moves-procedures';
import type { BANK_SPENDING_LIST } from '@intafaced/contracts/bank-spending-procedures';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import type { ExplorerAddressTxsPage } from '@intafaced/contracts/indexer-procedures';
import { exactUnits } from '../../../features/protocol/wallet/transfer';
import { APP_CHAIN_ID, createExplorerApi, doorIn, nativeCurrency, networkLabel, type DoorIn } from '../../../features/protocol/plain';
import type { VenueFill, VenueFundingPayment } from '../../../features/trade/venue-api';
import { reloadVenueReads } from '../../../features/trade/venue/shared-read';
import { still } from '../../base/known';
import type { Time } from '../../plug';
import * as account from '../account';
import { answered, api, owner, read, userId, venueSays } from '../services';
import { later } from '../later';
import {
  all,
  countsPersonal,
  derive,
  has,
  kept,
  live,
  LOADING,
  map,
  perKey,
  perObject,
  readNow,
  type Answer,
  type Get,
  type Store,
} from '../store';
import { mayHaveOthers, paidElsewhere } from './copied';
import { ordersTraded } from './orders-wallet';
import { between } from '../pay/whose-payment';
import {
  aloneIn,
  betweenIn,
  calledWallet,
  handedTo,
  isFromUs,
  movedOf,
  namedIn,
  type Apart,
  type Between,
  type Cost,
  type Departed,
  type Handed,
  type Left,
  type Moved,
  type Passed,
} from './moved';
import { names } from './named';
import { namedBySent, overCircle } from './over-circle';
import { ideasUnlisted, ideaMoves, readsIdeas } from './ideas';
import { withPlace } from './place-dollars';
import { asksWhere, protectedMoves } from './protected';
import { savingsAt } from './savings';
import type { Arrival, Way } from './once';
import { dec, str, sub, sumOf, ZERO } from '../../../data/decimal';
import { createTold } from './told';
import type { Names } from './names';
import { neverThere } from './never-there';
import { asOpen, credits, depositRoute, intoSpending, mine, spendingKept, takenName, theirWallets, wallet } from './reads';

const BEGINNING = new Date(0).toISOString();
/** Years of trades are many pages, so the whole list is read again seldom. The last week of it comes in by a read of its own. */
const LONG_MS = 600_000;
const AGAIN_MS = 15_000;

/** From the first day on. */
const allFills = account.own<VenueFill[]>(
  (one) => `next-fills-all:${one}`,
  (from, one, signal) => account.orNone(from.fills(one, BEGINNING, signal, { origins: 'true' })),
  LONG_MS,
  AGAIN_MS,
);
/** Its read is asked for again by itself when older funding came to our service. */
export const everyFundingKey = (one: string): string => `next-funding-all:${one}`;
const allFunding = account.own<VenueFundingPayment[]>(
  everyFundingKey,
  (from, one, signal) => account.orNone(from.fundingPayments(one, BEGINNING, signal)),
  LONG_MS,
  AGAIN_MS,
);
export const departed = account.own<Departed[]>(
  (one) => `next-departures:${one}`,
  (from, one, signal) => account.orNone(from.departures(one, signal)),
  account.MOVES_MS,
);
export const apart = account.own<Apart[]>(
  (one) => `next-own-moves:${one}`,
  (from, one, signal) => account.orNone(from.ownMoves(one, signal)),
  account.MOVES_MS,
);

// ---------------------------------------------------------------- the wallet

export interface Passage {
  readonly network: string;
  readonly chainId: number;
  /** From when on everything that moved there is listed. Null: nobody reads this network, so what moved there isn't known. */
  readonly from: Time | null;
  /** The last block that is in the list. The wallet itself is read apart from it, and can be ahead. */
  readonly whole?: number;
  /** The reader of this network is behind the chain: what moved there after this moment isn't in the list yet. Null: nothing is. Left out: it is up to date. */
  readonly behindSince?: Time | null;
  /** The coins that are looked for there. Null: all of them. */
  readonly coins: readonly string[] | null;
  readonly rows: readonly Passed[];
  /** What each transaction of the wallet's own cost, as far as the network's list says it. */
  readonly costs: readonly Cost[];
}
const PAGES = 10;
type Row = ExplorerAddressTxsPage['rows'][number];

const low = (value: string | null | undefined) => (value ?? '').toLowerCase();
const unitsOf = (amount: string, decimals: number) => exactUnits(BigInt(amount), decimals);
/** What it cost the wallet. A missing fee matters only when the wallet sent the transaction. */
export const costOf = (row: Row, network: string, native: { symbol: string; decimals: number } | null, owner: string): Cost[] =>
  !native || row.fee === '0' || (row.from ? low(row.from) !== low(owner) : !row.fee)
    ? []
    : [
        {
          hash: low(row.hash),
          at: row.timestamp * 1000,
          network,
          asset: native.symbol,
          amount: row.fee ? unitsOf(row.fee, native.decimals) : null,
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
  const base = {
    block: row.blockHeight,
    hash: low(row.hash),
    at: row.timestamp * 1000,
    network,
    failed: row.status !== 'success',
    link: null,
    ...(row.from ? { by: low(row.from) } : {}),
  };
  const known = (token: string) => sure.has.has(low(token));
  return [
    ...row.transfers.flatMap((one, k): Passed[] =>
      one.direction === 'self' || one.token.decimals === null
        ? []
        : [
            {
              ...base,
              token: low(one.token.address),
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
      const now = await explorer.addressTxsUpTo(PAGES, chainId, address, signal);
      if (!now.ok) return now;
      const { rows, nextCursor, coverage, asOfHeight, behindSince, asOf } = now.data;
      // a page that is still to come hides everything older than the last row
      const reach = nextCursor ? (rows.at(-1)?.timestamp ?? 0) * 1000 : (coverage?.since ?? 0) * 1000;
      const sure = { has: new Set(tokens), name: dollar };
      return {
        ok: true,
        data: {
          value: {
            network: name,
            chainId,
            from: asOfHeight === null ? null : reach,
            ...(asOfHeight === null ? {} : { whole: asOfHeight }),
            ...(behindSince === undefined ? {} : { behindSince: behindSince && behindSince * 1000 }),
            coins: coverage?.tokens ?? null,
            rows: rows.flatMap((row) => passedOf(row, name, coin, sure)),
            costs: rows.flatMap((row) => costOf(row, name, coin, address)),
          },
          asOf,
        },
      };
    },
    20_000,
  );
});
const toldOn = perKey(() => createTold());
/** Each network the person's wallet uses, by what its list of moves is asked for. */
function passageKeys(get: Get): { chainId: number; key: string }[] {
  const [{ address }, says] = [get(owner), get(venueSays)];
  if (address === null || !has(says)) return [];
  const up = says.value && withPlace(get, says.value);
  const door = doorIn(up);
  return [...new Set([up?.chainId ?? APP_CHAIN_ID, APP_CHAIN_ID])].map((chainId) => {
    const sure = [
      ...(door?.chainId === chainId ? [door.token] : []),
      ...(up?.withdrawalNetworks ?? []).filter((one) => one.chainId === chainId).map((one) => one.token),
    ];
    return { chainId, key: [chainId, address, takenName(door), ...new Set(sure.map(low))].join(' ') };
  });
}
/** What moved in and out of the person's wallet, on each network it uses. */
export function passages(get: Get): { name: string; chainId: number; now: Answer<Passage> }[] {
  const [user, { address }, says] = [get(userId), get(owner), get(venueSays)];
  if (user === null || address === null) return [];
  // without it nothing says which coin is a dollar, nor which address is the exchange's own
  if (!has(says)) return [{ name: networkLabel(APP_CHAIN_ID).name, chainId: APP_CHAIN_ID, now: says }];
  return passageKeys(get).map(({ chainId, key }) => ({
    name: networkLabel(chainId).name,
    chainId,
    now: map(answered(get(passageOn(key))), (one) => toldOn(key)(account.whose(get), one)),
  }));
}
/**
 * Where a network's own coin comes from that we put into a wallet for its fees: the address of our own exchange, which sends that coin to nobody for
 * another reason (`startChainDeposits` in `packages/venue-sim`). Nobody does it at an exchange that isn't ours.
 */
function weGive(get: Get): { readonly feesFrom?: string; readonly feesOn?: string } {
  const says = get(venueSays);
  const up = has(says) ? says.value : null;
  return up?.venue.practice && up.deposit ? { feesFrom: low(up.deposit.address), feesOn: networkLabel(up.deposit.chainId).name } : {};
}
/**
 * Who put the coin into the wallet that pays its network's fees. `us`: all that lies there, and nothing of it came from anybody else. `unknown`: the
 * wallet's list can't be read, so nobody can say. Null: somebody else sent some of it, or the list hasn't told it yet.
 */
export const feeCoinFrom = live(account.whose, (get): Answer<'us' | 'unknown' | null> => {
  const gives = weGive(get);
  const at = Date.now();
  if (gives.feesFrom === undefined) return { value: null, at };
  const reads = passages(get).map(({ chainId, now }) => ({ now, coin: nativeCurrency(chainId)?.symbol ?? '' }));
  if (reads.some(({ now }) => !has(now) && now.missing === 'loading')) return LOADING;
  if (reads.some(({ now, coin }) => typeof wholeOf(now, coin) !== 'number')) return { value: 'unknown', at };
  const came = reads.flatMap(({ now }) => (has(now) ? now.value.rows : [])).filter((one) => one.way === 'in' && !one.failed && !one.token);
  const lies = wallet(get).flatMap(({ coins }) => (has(coins) ? coins.value.filter((one) => one.token === null) : []));
  const sum = (all: readonly { readonly amount: string }[]) => sumOf(all.map((one) => dec(one.amount) ?? 0n));
  const isOurs = came.length > 0 && came.every((one) => isFromUs(one, gives)) && sum(lies) <= sum(came);
  return { value: isOurs ? 'us' : null, at };
});
/** Asks what moved in the wallet now, and not at its next turn. */
export const askPassages = (): void => reloadVenueReads(...passageKeys(readNow).map(({ key }) => `next-passage:${key}`));

/** Up to which block the wallet's list on this network is whole, for that coin. Null: nobody can read it. Undefined: it is still being read. */
const wholeOf = (now: Answer<Passage>, asset: string): number | null | undefined => {
  if (!has(now)) return now.missing === 'loading' ? undefined : null;
  const { coins, whole } = now.value;
  return coins === null || coins.includes(asset) ? (whole ?? null) : null;
};
/** Everything that left the wallet, as its own lists have it. They tell it before the place it goes to does. */
export const leftWallet = (get: Get): readonly (Passed & { readonly chainId: number })[] =>
  passages(get).flatMap(({ chainId, now }) =>
    has(now) ? now.value.rows.filter((row) => row.way === 'out' && !row.failed).map((row) => ({ ...row, chainId })) : [],
  );
export const departsOn = (get: Get, chainId: number, asset: string): Pick<Arrival, 'whole'> => ({
  whole: Object.fromEntries(
    passages(get).flatMap((one) => (one.chainId === chainId ? [[`wallet-${chainId}`, wholeOf(one.now, asset)]] : [])),
  ),
});
/**
 * What the wallet's own lists say of these withdrawals: which arrived, by number, and with which block. The exchange says so later, with some bridges by
 * minutes, and until then a page that is opened anew finds the money in the wallet and still on its way. `cameAt`: when each of them arrived.
 */
export function landedIn(
  get: Get,
  left: readonly Left[],
): { readonly cameAt: ReadonlyMap<string, Time>; readonly arrivalOf: (nonce: string, asset: string) => Arrival } {
  const lists = passages(get);
  const none = {
    fills: [],
    funding: [],
    arrivals: [],
    landings: [],
    departed: [],
    apart: [],
    own: [],
    door: null,
    till: null,
    credits: [],
  };
  const passed = lists.flatMap(({ now }) => (has(now) ? now.value.rows : []));
  const moved = passed.length > 0 ? movedOf({ ...none, address: low(get(owner).address), left, passed }) : [];
  const rows = new Map(lists.flatMap(({ chainId, now }) => (has(now) ? now.value.rows.map((row) => [row.hash, { chainId, row }]) : [])));
  const [cameAt, came] = [new Map<string, Time>(), new Map<string, NonNullable<Arrival['came']>>()];
  for (const { nonce } of left) {
    const one = moved.find(({ id, state }) => id === `withdrawal:${nonce}` && state === 'done');
    const found = rows.get(one?.proof?.value ?? '');
    if (!found) continue;
    cameAt.set(nonce, found.row.at);
    if (found.row.block !== undefined) came.set(nonce, { id: `wallet-${found.chainId}`, block: found.row.block });
  }
  return {
    cameAt,
    arrivalOf: (nonce, asset) => {
      const arrived = came.get(nonce);
      const whole = Object.fromEntries(lists.map(({ chainId, now }) => [`wallet-${chainId}`, wholeOf(now, asset)]));
      return { whole, ...(arrived ? { came: arrived } : {}) };
    },
  };
}

// ---------------------------------------------------------------- Spending

const ownMoves = mine('money-own-moves', (signal) => api.read().call(BANK_OWN_MOVES_LIST, { limit: 100 }, { signal }), 15_000);

/** So long what Spending paid out can still be on its way, where the wallet's own list says what arrived, and where nobody can read that. */
const PAID_MS = 10 * 60_000;
const UNREAD_MS = 2 * 60_000;
/**
 * What left Spending for their own wallet. The bank says that it sent it and never that it arrived: the wallet's own list does, by the transaction it came
 * in. Its balance falls while it is being sent (`opening`), so until the bank says "sent" nobody knows in which of the two it lies.
 */
export function outOfSpending(get: Get): Answer<readonly Way[]> {
  if (spendingKept(get) === null) return { value: NONE, at: Date.now() };
  const [own, lists, address] = [ownMoves(get), passages(get), low(get(owner).address)];
  if (!has(own)) return own;
  const value = own.value.flatMap((one): Way[] => {
    const { id, assetId: asset, amount, deliveryTx, status } = one;
    const whole = Object.fromEntries(
      // without its transaction no list can say which one it is
      lists.map(({ chainId, now }) => [`wallet-${chainId}`, status === 'sent' && !deliveryTx ? null : wholeOf(now, asset)]),
    );
    const isRead = Object.values(whole).some((one) => one !== null);
    const leftAt = Date.parse(one.sentAt ?? one.createdAt);
    if (low(one.wallet) !== address || Date.now() - leftAt > (status === 'sent' && isRead ? PAID_MS : UNREAD_MS)) return [];
    const found = lists.flatMap(({ chainId, now }) =>
      (deliveryTx && has(now) ? now.value.rows : [])
        .filter((row) => row.hash === low(deliveryTx) && row.way === 'in' && !row.failed)
        .map((row) => ({ chainId, row })),
    )[0];
    const block = found?.row.block;
    return [
      {
        id,
        from: 'spending',
        to: 'wallet',
        asset,
        amount: found?.row.amount ?? str(sub(dec(amount) ?? ZERO, dec(one.partnerFee) ?? ZERO)),
        takes: amount,
        leftAt,
        heardAt: own.at,
        ...(status === 'sent' ? {} : { unsaid: true }),
        ...(found ? { there: true, cameAt: found.row.at } : {}),
        arrival: { whole, ...(block === undefined ? {} : { came: { id: `wallet-${found!.chainId}`, block } }) },
      },
    ];
  });
  return { ...own, value };
}
/**
 * What can explain that Spending holds more or less than before: when the bank's answers were read, and the lists of the other places, of each the one that
 * was read longest ago. `sends`: it is just sending something to a wallet of theirs. Its book has that as gone, and its list doesn't say yet that it went.
 */
export function spendingExplained(get: Get): { readonly bankAt: Time; readonly listsAt: Time; readonly sends: boolean } {
  const [own, lies] = [ownMoves(get), spendingKept(get)];
  const oldest = (all: readonly (Answer<unknown> | null)[]): Time => Math.min(...all.map((one) => (one && has(one) ? one.at : -Infinity)));
  const isNew = (one: { readonly createdAt: string }) => Date.now() - Date.parse(one.createdAt) < UNREAD_MS;
  return {
    bankAt: oldest([own, lies]),
    listsAt: oldest([account.withdrawals(get), ...passages(get).map(({ now }) => now)]),
    sends: has(own) && own.value.some((one) => one.status !== 'sent' && isNew(one)),
  };
}
/** Asks Spending now what lies there and what it paid out, and not at its next turn. */
export const askSpending = (): void => {
  const user = userId.read();
  if (user !== null)
    reloadVenueReads(...['own-moves', 'spaces', 'partner-holds', 'pay-yourself'].map((name) => `next-money-${name}:${user}`));
};

type Said = ProcedureOutput<typeof BANK_SPENDING_LIST>;
type Spent = Pick<Said, 'more'> & { readonly rows: readonly Moved[] };
const spentRows = mine(
  'money-spent',
  async (signal) => {
    const asked = await import('@intafaced/contracts/bank-spending-procedures');
    return api.read().call(asked.BANK_SPENDING_LIST, undefined, { signal });
  },
  15_000,
);
/** What a payment from Spending reads like comes in a file of its own, and only for whoever has one. */
export const spentWords = later(() => import('./spent'));
const spentHere = spentWords.live(({ spentOf }) => still({ is: 'known', value: spentOf, at: 0 }));
const spentLines = perObject((said: Said): Spent => {
  const words = spentWords.here();
  return { rows: words ? said.rows.map(words.spentOf) : [], more: said.more };
});
const paidFrom = (get: Get): Answer<Spent> => {
  const said = spentRows(get);
  if (!has(said)) return said;
  const here = said.value.rows.length > 0 ? get(spentHere) : null;
  if (here?.is === 'loading') return LOADING;
  if (here?.is === 'unknown') return { missing: 'unread', why: here.why };
  return map(said, spentLines);
};

// ---------------------------------------------------------------- their other wallets

const calledAll = perKey((all): ReadonlyMap<string, string> => new Map(JSON.parse(all) as [string, string][]));
/** Every wallet of theirs but the open one, each as a sentence calls it. */
const theirs = (get: Get): ReadonlyMap<string, string> => {
  const { address } = get(owner);
  const others = theirWallets(get).filter((one) => one.address !== address);
  return calledAll(JSON.stringify(others.map((one) => [one.address, calledWallet(one)])));
};
/** What their other trading accounts sent here. An account that can't be read tells nothing, and then what came from it reads as received. */
const handedHere = (get: Get, address: string): { readonly all: readonly Handed[]; readonly waits: boolean } => {
  let waits = false;
  const all = [...theirs(get).keys()].flatMap((from) => {
    const as = asOpen(get, from);
    const [left, gone] = [account.withdrawals(as), departed(as)];
    waits ||= [left, gone].some((one) => !has<unknown>(one) && one.missing === 'loading');
    return handedTo(address, from, has(left) ? left.value : NONE, has(gone) ? gone.value : NONE);
  });
  return { all, waits };
};

/** Where money is on its way and what came or left last, without the long lists of trades. Every list has to answer: otherwise "nothing is on its way" isn't known. */
export const passing: Store<Answer<readonly Moved[]>> = derive((get) => {
  const { address } = get(owner);
  const none = { value: null, at: Date.now() };
  const [own, till, filled] = spendingKept(get) === null ? [none, none, none] : [ownMoves(get), intoSpending(get), credits(get)];
  const spent: Answer<Spent | null> = spendingKept(get) === null ? none : paidFrom(get);
  const called = names(get);
  return all(
    [account.arrivals(get), account.deposits(get), account.withdrawals(get), departed(get), own, till, filled, spent],
    (came, coming, went, sent, bank, into, seen, paid) =>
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
          spent: paid?.rows ?? [],
          door: null,
          till: into?.address ?? null,
          credits: seen ?? [],
          protected: get(protectedMoves),
          theirs: theirs(get),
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
    readonly of: 'trading' | 'wallet' | 'spending' | 'orders' | 'ideas';
    readonly words: string;
    readonly came?: true;
    readonly chainId?: number;
    /** Nobody asks again: the wallet isn't connected for trading, and until it is no list of its trading account can be read. */
    readonly unconnected?: true;
  }[];
  /** Of the orders from their own wallet, on a network of its own. `unread`: what is missing. `note`: what isn't listed there at all. */
  readonly orders?: { readonly unread: string | null; readonly note: string };
  /** What is missing of what their ideas made. Absent: nothing. */
  readonly ideas?: string;
}
/** Six lists of the exchange said each for itself that it couldn't be read, and that we keep asking (#21397). It is one thing, and only the person can change it. */
const NOT_CONNECTED = 'This wallet isn’t connected for trading. Its trading account history isn’t listed';
const NONE: readonly never[] = [];
/** Two ask: with only what answers now, and with what was said before (`listedWith`). Most of the time it is the same, and is made once. */
const SIDES = 2;
/** The whole list, with what the read of its last week says of the same rows. */
const newest = <T>(id: (one: T) => string) =>
  kept(
    ({ all, fresh }: { all: readonly T[]; fresh: readonly T[] }) => [...new Map([...all, ...fresh].map((one) => [id(one), one])).values()],
    SIDES,
  );
const newestFills = newest<VenueFill>((one) => one.fillId);
const newestFunding = newest<VenueFundingPayment>((one) => one.paymentId);
const inWallet = kept((all: readonly (readonly Passed[])[]) => all.flat(), SIDES);
const paidThere = kept((all: readonly (readonly Cost[])[]) => all.flat(), SIDES);
const everyMove = kept(movedOf, SIDES);
const sameHanded = kept(({ all }: { all: readonly Handed[] }) => all, SIDES);
/** What arrived, where money goes in over Circle: named by what left the wallet for it. */
const carriedOver = kept(
  ({ came, rows, door }: { came: readonly account.Arrival[]; rows: readonly Passed[]; door: DoorIn }) =>
    namedBySent(came, overCircle(rows, door)),
  SIDES,
);
const named = kept(
  ({ moved, called, paid }: { moved: readonly Moved[]; called: Names; paid: Between }) => betweenIn(namedIn(moved, called), paid),
  SIDES,
);

/** The exchange's own lists, each as it was read last. */
export const tradingReads = (get: Get): readonly Answer<unknown>[] =>
  [allFills, allFunding, account.arrivals, departed, apart].map((one) => one(get));

/** When the lists that tell how a coin came into the trading account, or left it, were read: the one that was read longest ago. */
export function coinsReadAt(get: Get): Time {
  const reads: Answer<unknown>[] = [account.arrivals(get), departed(get), apart(get), account.readFills(get)];
  return Math.min(...reads.flatMap((one) => (has(one) ? [one.at] : [])));
}

/** May give a list that doesn't answer what it said before. `words`: the name of the list. */
export type Recall = <T>(one: Answer<T>, words: string) => Answer<T>;
const asIs: Recall = (one) => one;

/** How far the wallet's list may be behind the time it gives. */
const BEHIND_MS = 15_000;
/** `drawn`: for the eye only. No money is counted from it, so it may know a little earlier where a deposit came from. */
function listing(get: Get, recall: Recall, drawn = false): Answer<Listed> {
  const { address } = get(owner);
  const whole = allFills(get);
  if (address === null) return has(whole) ? LOADING : whole;
  const gaps: Listed['gaps'][number][] = [];
  const isWhole = countsPersonal();
  const isNever = neverThere(get) !== null;
  let [waits, at, late] = [false, Infinity, false];
  const take = <T>(
    read: Answer<T>,
    of: Listed['gaps'][number]['of'],
    words: string,
    more?: { came?: true; chainId?: number },
  ): T | null => {
    const one = recall(read, words);
    if (has(one)) {
      [at, late] = [Math.min(at, one.at), late || one.late === true];
      return one.value;
    }
    if (one.missing === 'loading') waits = true;
    else if (isNever && one.unconnected) return null;
    else if (!one.unconnected) gaps.push({ of, words, ...more });
    else if (!gaps.some((gap) => gap.unconnected)) gaps.push({ of, words: NOT_CONNECTED, unconnected: true });
    return null;
  };
  const trading = 'at the exchange couldn’t be read';
  const [fills, paid] = [take(whole, 'trading', `Your trades ${trading}`), take(allFunding(get), 'trading', `Your funding ${trading}`)];
  const came = take(account.arrivals(get), 'trading', `Your deposits ${trading}`, { came: true });
  const coming = take(account.deposits(get), 'trading', `Deposits on their way ${trading}`, { came: true });
  const went = take(account.withdrawals(get), 'trading', `Your withdrawals ${trading}`);
  const sent = take(departed(get), 'trading', `Your transfers to others ${trading}`);
  const beside = take(apart(get), 'trading', `Rewards, and transfers with sub-accounts and vaults ${trading}`);
  const wallets = passages(get);
  const passed = wallets.flatMap(({ name, chainId, now }): Passage[] => {
    const words = `Your wallet transfers on ${name} couldn’t be read`;
    const one = take(now, 'wallet', words, { chainId });
    if (!one || one.behindSince === undefined || (has(now) && !now.late)) return one ? [one] : [];
    // it was behind when it last answered, and nobody can say how far it is now
    gaps.push({ of: 'wallet', words, chainId, came: true });
    const { behindSince: _, ...rest } = one;
    return [rest];
  });
  const bank = spendingKept(get) !== null;
  // without it a payment into Spending would read as money sent to a stranger
  const into = bank ? take(intoSpending(get), 'spending', 'The deposit address of Spending couldn’t be read') : null;
  const filled = bank ? credits(get) : null;
  const own = !bank ? NONE : take(ownMoves(get), 'spending', 'Transfers between Spending and your wallet couldn’t be read');
  const spent = bank ? take(paidFrom(get), 'spending', 'Your card and bank payments couldn’t be read') : null;
  if (spent?.more) gaps.push({ of: 'spending', words: `Only your last ${spent.rows.length} card and bank payments are listed` });
  // where the wallet's own list has that network, its trades stand there already
  const asked = ordersTraded(get, (chainId) =>
    wallets.some((one) => one.chainId === chainId && !(has(one.now) && one.now.value.from === null)),
  );
  const handed = handedHere(get, address.toLowerCase());
  if (handed.waits) waits = true;
  const ordered = asked && recall(asked, 'What orders from your wallet traded');
  if (ordered && !has(ordered) && ordered.missing === 'loading') waits = true;
  // without it money that only went to a protected account would read as sent to a stranger
  if (waits || asksWhere(get) || readsIdeas(get)) return LOADING;
  const says = get(venueSays);
  const elsewhere = paidElsewhere(get);
  const [week, weekPaid] = [account.readFills(get), account.funding(get)];
  const traded = newestFills({ all: fills ?? NONE, fresh: has(week) ? week.value : NONE });
  const funding = newestFunding({ all: paid ?? NONE, fresh: has(weekPaid) ? weekPaid.value : NONE });
  const door = has(says) ? doorIn(says.value) : null;
  const home = has(says) ? wallets.find((one) => one.chainId === says.value?.chainId)?.now : undefined;
  const walletTo = drawn && home && has(home) && !home.late && home.value.from !== null ? home.at - BEHIND_MS : null;
  // asked for only when it matters: with another time the whole list would be made again
  const route = walletTo !== null && came?.some((one) => Date.parse(one.arrivedAt) > walletTo) ? depositRoute(get) : LOADING;
  const newer = has(route) && route.value !== null && route.value.credits !== 'account';
  const rows = inWallet(passed.map((one) => one.rows));
  const moved = everyMove({
    address: address.toLowerCase(),
    fills: traded,
    funding,
    arrivals: came && door?.circle ? carriedOver({ came, rows, door }) : (came ?? NONE),
    landings: coming ?? NONE,
    left: went ?? NONE,
    departed: sent ?? NONE,
    ...(sent && mayHaveOthers(get) ? { others: true as const } : {}),
    apart: beside ?? NONE,
    passed: rows,
    costs: paidThere(passed.map((one) => one.costs)),
    own: own ?? NONE,
    spent: spent?.rows ?? NONE,
    ordered: ordered && has(ordered) ? ordered.value.rows : NONE,
    door: door?.address ?? null,
    ...weGive(get),
    till: into?.address ?? null,
    credits: filled && has(filled) ? filled.value : NONE,
    protected: get(protectedMoves),
    ideas: get(ideaMoves),
    savings: get(savingsAt),
    theirs: theirs(get),
    handed: sameHanded({ all: handed.all }),
    ...(elsewhere ? { elsewhere } : {}),
    ...(came && coming && elsewhere ? {} : { unread: true as const }),
    ...(newer && walletTo !== null ? { walletTo } : {}),
  });
  const ofOrders: Pick<Listed, 'orders'> = !ordered
    ? {}
    : has(ordered)
      ? { orders: { unread: ordered.value.unread, note: ordered.value.note } }
      : { orders: { unread: 'Fills of your wallet orders couldn’t be read', note: '' } };
  const unread = ideasUnlisted(get);
  const told = named({ moved, called: names(get), paid: get(between) });
  return {
    value: {
      moved: isWhole ? told : aloneIn(told),
      fills: traded,
      funding,
      passages: passed,
      gaps: isWhole ? gaps : gaps.filter((one) => one.of === 'trading' || one.of === 'wallet'),
      ...ofOrders,
      ...(isWhole && unread ? { ideas: unread } : {}),
    },
    at: Number.isFinite(at) ? at : Date.now(),
    ...(late ? { late } : {}),
  };
}

/** Everything that happened, from every list that answers. While one is still being read, the whole is. */
export const listed: Store<Answer<Listed>> = derive((get) => listing(get, asIs));
/**
 * Whether everything that says what left trading for the wallet or Spending was read, and `listed` holds it. A list that failed is only a gap there, so
 * an empty one can mean that nothing left or that nobody knows. A last good answer whose newest read failed doesn't count: money may have left since.
 */
export const leftRead: Store<boolean> = derive((get) => {
  const reads: Answer<unknown>[] = [account.withdrawals(get), departed(get), ...(spendingKept(get) === null ? [] : [intoSpending(get)])];
  return has(get(listed)) && reads.every((one) => has(one) && one.late !== true);
});
/** The same with what `recall` still knows of a list: only for what is drawn. Money is never counted from it. */
export const listedWith = (recall: (get: Get) => Recall): Store<Answer<Listed>> => derive((get) => listing(get, recall(get), true));
