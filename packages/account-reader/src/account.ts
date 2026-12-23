import type { Json } from '@intafaced/venue-hyperliquid/wire-json';
import {
  dollarsOf,
  fillsOf,
  fullMarketsOf,
  isOldNews,
  loansOf,
  marginModeOf,
  ordersOf,
  placesOf,
  roleOf,
  slicedOrdersOf,
  subAccountsInUseOf,
  timeOf,
  tradingKeysOf,
} from './answers.js';
import { addressOf } from './door.js';
import type { Line } from './line.js';
import type { PublicAccountEvents, PublicOrder, PublicPlace, PublicSlicedOrder, PublicTerms } from './types.js';

const ASK_AGAIN_MS = 5 * 60_000;
/** What was not confirmed for this long counts as unknown. */
const KEEP_MS = 3 * ASK_AGAIN_MS;
const AFTER_FAILURE_MS = 30_000;
/** The dollars that all positions share can be withdrawn without a trade. */
const DOLLARS_AGAIN_MS = 30_000;
/** What a trade touches is read again at once, and no more often than this. */
const READ_AGAIN_MS = 10_000;
/**
 * The clock of this computer may differ so much from the exchange's. Beyond that it can as well be the answers that are old. An old one
 * can pass for new by no more than this.
 */
const CLOCKS_APART_MS = 20_000;
/** External: a coin that is bought outright has a number or a pair as its name: "@107", "PURR/USDC". */
const OUTRIGHT = /^[@#]|\//;

type Term = keyof PublicTerms;
type Asks = { readonly [K in Term]: () => Promise<NonNullable<PublicTerms[K]>> };
type Held = { readonly [K in Term]?: { readonly value: NonNullable<PublicTerms[K]>; readonly atMs: number } };
/** The full markets come first: only they depend on what is open. */
const TERMS: readonly Term[] = ['fullMarkets', 'role', 'marginMode', 'tradingKeys', 'dollars', 'loans', 'subAccountsInUse'];

/**
 * Follows one public account until the returned function is called. Positions and orders come by themselves; the rest is asked every five
 * minutes, and dollars that all positions share every half minute. After a trade nothing is told until the orders have been read again: those from before may protect nothing that is open now.
 */
export function followAccount(
  { line, clock }: { readonly line: Line; readonly clock: () => number },
  asked: string,
  events: PublicAccountEvents,
): () => void {
  const address = addressOf(asked);
  let held: Held = {};
  let places: PublicPlace[] | null = null;
  let orders: PublicOrder[] | null = null;
  let slicedOrders: PublicSlicedOrder[] | null = null;
  let atMs = 0;
  /** How far the exchange's time was behind this clock when an answer took the shortest: the difference of the clocks. */
  let behind = Infinity;
  let sizes = '';
  /** How many trades there were, how many before the orders were last asked for, and how many before those that are here. */
  let trades = 0;
  let askedAfter = 0;
  let readAfter = 0;
  let resting: ReturnType<typeof setTimeout> | undefined;
  let asking = false;
  let over = false;
  let again: ReturnType<typeof setTimeout> | undefined;

  const kept = <T>(term: { readonly value: T; readonly atMs: number } | undefined): T | null =>
    term !== undefined && clock() - term.atMs < KEEP_MS ? term.value : null;

  function tell(): void {
    if (over || places === null || orders === null || slicedOrders === null || readAfter !== trades) return;
    events.onAccount({
      atMs,
      places,
      orders,
      slicedOrders,
      dollarsAtMs: held.dollars?.atMs ?? null,
      terms: {
        role: kept(held.role),
        marginMode: kept(held.marginMode),
        tradingKeys: kept(held.tradingKeys),
        dollars: kept(held.dollars),
        loans: kept(held.loans),
        subAccountsInUse: kept(held.subAccountsInUse),
        fullMarkets: kept(held.fullMarkets),
      },
    });
  }

  /** From here on the dollars are unknown too, also when an answer from before is still on its way. */
  function moved(): void {
    trades += 1;
    held = { ...held, dollars: undefined };
  }
  function forget(why: 'no connection' | 'unreadable'): void {
    places = orders = slicedOrders = null;
    behind = Infinity;
    moved();
    // Whatever orders come next are new.
    askedAfter = trades;
    rest();
    events.onAway(why);
  }
  function traded(): void {
    moved();
    events.onAway('changed');
    readAgain();
  }
  function readAgain(): void {
    if (over || resting !== undefined) return;
    askedAfter = trades;
    line.renew({ of: 'orders', address });
    void readTerm('dollars');
    void readTerm('fullMarkets');
    rest();
  }
  /** What got lost on its way, or was overtaken by another trade or a new connection, is asked for once more. */
  function rest(): void {
    clearTimeout(resting);
    resting = setTimeout(() => {
      resting = undefined;
      if (places === null) rest();
      else if (readAfter !== trades || held.dollars === undefined) readAgain();
    }, READ_AGAIN_MS);
  }

  const reads =
    (take: (data: Json) => void) =>
    (data: Json): void => {
      try {
        take(data);
      } catch {
        // Something came that this doesn't understand: then nothing is known.
        forget('unreadable');
        return;
      }
      tell();
    };

  const asks: Asks = {
    role: async () => roleOf(await line.ask({ of: 'role', address })),
    marginMode: async () => marginModeOf(await line.ask({ of: 'marginMode', address })),
    tradingKeys: async () => tradingKeysOf(await line.ask({ of: 'tradingKeys', address })),
    loans: async () => loansOf(await line.ask({ of: 'loans', address })),
    subAccountsInUse: async () => subAccountsInUseOf(await line.ask({ of: 'subAccounts', address })),
    dollars: async () => {
      const answer = await line.ask({ of: 'coins', address });
      // The open profit inside this figure can only be taken off while the positions are known.
      if (places === null) throw new Error('the positions are not known');
      return dollarsOf(answer, places);
    },
    fullMarkets: async () => {
      const lists = (places ?? []).filter(({ positions }) => positions.length > 0).map(({ list }) => list);
      const answers = await Promise.all(lists.map(async (list) => fullMarketsOf(await line.ask({ of: 'fullMarkets', list }), list)));
      return answers.flat();
    },
  };

  async function readTerm(term: Term): Promise<boolean> {
    const before = trades;
    try {
      const value = await asks[term]();
      if (term === 'dollars' && before !== trades) return true; // They are asked for again already.
      held = { ...held, [term]: { value, atMs: clock() } };
    } catch {
      return false;
    }
    tell();
    return true;
  }

  async function askTerms(): Promise<void> {
    if (asking || over) return;
    asking = true;
    clearTimeout(again);
    const got = await Promise.all(TERMS.map(readTerm));
    asking = false;
    if (over) return;
    again = setTimeout(() => void askTerms(), got.includes(false) ? AFTER_FAILURE_MS : ASK_AGAIN_MS);
  }

  const offs = [
    line.hear(
      { of: 'places', address },
      reads((data) => {
        const first = places === null;
        places = placesOf(data);
        // Something that arrives now can still be old. A time in the future counts as old too.
        const late = clock() - timeOf(data);
        behind = Math.min(behind, late);
        atMs = clock() - (Math.abs(behind) > CLOCKS_APART_MS ? Math.abs(late) : late - behind);
        const was = sizes;
        sizes = places
          .flatMap(({ positions }) => positions.map(({ coin, side, size }) => `${coin} ${side} ${size}`))
          .sort()
          .join();
        if (first) void askTerms();
        else if (sizes !== was) traded();
      }),
    ),
    line.hear(
      { of: 'orders', address },
      reads((data) => {
        orders = ordersOf(data);
        readAfter = askedAfter;
      }),
    ),
    line.hear(
      { of: 'slicedOrders', address },
      reads((data) => {
        slicedOrders = slicedOrdersOf(data);
      }),
    ),
    line.onUp((up) => {
      if (!up) forget('no connection');
    }),
  ];
  if (events.onFills !== undefined) {
    offs.push(
      line.hear({ of: 'fills', address }, (data) => {
        try {
          const fills = fillsOf(data, address);
          // A coin is paid for with the dollars behind the positions, where these share them.
          const paid = !isOldNews(data) && kept(held.marginMode) !== 'by list' && fills.some(({ coin }) => OUTRIGHT.test(coin));
          if (places !== null && paid) traded();
          events.onFills?.(fills);
        } catch {
          forget('unreadable');
        }
      }),
    );
  }
  const dollarsAgain = setInterval(() => {
    if (places !== null && kept(held.marginMode) === 'one for all') void readTerm('dollars');
  }, DOLLARS_AGAIN_MS);
  return () => {
    over = true;
    clearInterval(dollarsAgain);
    clearTimeout(again);
    clearTimeout(resting);
    for (const off of offs) off();
  };
}
