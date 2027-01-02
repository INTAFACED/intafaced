/**
 * What lies in a person's protected accounts, for their total and for the list of what moved. It is theirs: money that goes there only changes its place.
 * The engine that reads those accounts comes in a file of its own (`live/protected`), so it is joined where the page is put together (`live/index.ts`).
 */
import { coinName } from '@intafaced/contracts/coin-name';
import { dec, sub, ZERO } from '../../../data/decimal';
import type { Dec } from '../../plug';
import type { Account } from '../../plug/protected';
import { owner, userId } from '../services';
import { derive, has, perLens, type Answer, type Get, type Store } from '../store';
import type { Coin } from './have';
import type { Left } from './moved';
import type { Arrival, Way } from './once';
import { isDollar } from './past';
import { createPlaceMemory, HAD_NONE, isPast } from './place-memory';
import { wallet } from './reads';

/** Something this browser sends out of a protected account to the person's own wallet. */
export interface Paying {
  readonly tx: string;
  readonly account: string;
  readonly asset: string;
  readonly amount: Dec;
}
interface Joined {
  /** Null: none can be had here. */
  readonly accounts: Store<Answer<readonly Account[] | null>>;
  readonly paying: Store<readonly Paying[]>;
  /** Asks now which accounts there are and what lies in them, and not at the next turn. */
  readonly again?: () => void;
}
let joined: Joined | null = null;
/** Said once, where the page is put together (`live/index.ts`). */
export const asksProtected = (one: Joined): void => void (joined = one);

/** Asks now, and not at the next turn: something has just moved there. */
export const askProtected = (): void => joined?.again?.();

const low = (address: string | null): string => (address ?? '').toLowerCase();
const NOTHING: Answer<null> = { value: null, at: 0 };
/** The addresses of the accounts this browser last knew of. Somebody without one must not wait for this read, nor hear that it failed. */
const memory = createPlaceMemory('protected-at');

/** Tells when the same person's wallet holds another amount on a network than it did a moment ago. One that can't be read hasn't changed. */
export function createMovedOut(tell: () => void): (whose: string, lies: ReadonlyMap<number, string>) => void {
  let last: { readonly whose: string; readonly lies: Map<number, string> } | null = null;
  return (whose, lies) => {
    if (last?.whose !== whose) last = { whose, lies: new Map() };
    let moved = false;
    for (const [chain, now] of lies) {
      moved ||= last.lies.has(chain) && last.lies.get(chain) !== now;
      last.lies.set(chain, now);
    }
    if (moved) tell();
  };
}
/** An account that was made on their phone is asked for once a minute here. Until then what went into it would be in no sum, and nothing would say so. */
const movedOut = perLens(() => createMovedOut(() => queueMicrotask(() => joined?.again?.())));
const inWallet = (get: Get): ReadonlyMap<number, string> =>
  new Map(
    wallet(get).flatMap(({ chainId, coins }) =>
      has(coins) && !coins.late ? [[chainId, coins.value.map((one) => `${one.asset}=${one.amount}`).join()] as const] : [],
    ),
  );

/** Every protected account of theirs. Null: they have none. */
const accounts = derive((get): Answer<readonly Account[] | null> => {
  const user = get(userId);
  if (!joined || user === null) return NOTHING;
  if (joined.again) movedOut()(user, inWallet(get));
  const now = get(joined.accounts);
  if (!has(now)) return now.missing === 'unread' && memory.last(user)?.length === 0 ? { ...now, why: HAD_NONE } : now;
  const all = now.value ?? [];
  memory.keep(
    user,
    all.map((one) => low(one.address)),
  );
  if (all.length > 0) return now;
  return isPast(now) ? { missing: 'unread', why: HAD_NONE } : NOTHING;
});
/** A key of theirs opens it, or it names their everyday wallet. That they only said so is no proof, and what lies there is then in no sum. */
const isProven = ({ key, everyday }: Account, wallet: string | null): boolean =>
  (key !== null && key !== 'other') || (wallet !== null && low(everyday) === low(wallet));
const proven = (get: Get): Answer<readonly Account[]> | null => {
  const [now, { address }] = [get(accounts), get(owner)];
  if (!has(now)) return now;
  return now.value === null ? null : { ...now, value: now.value.filter((one) => isProven(one, address)) };
};

export interface InProtected {
  /** Where it lies. None: there is only what they said is theirs. */
  readonly at: readonly string[];
  readonly coins: readonly Coin[];
  /** Coins without a price that didn't answer. */
  readonly unread: readonly string[];
  /** Accounts they said are theirs, and nothing on this device shows it. */
  readonly unproven: readonly string[];
  /** The block all of them were read at, or the earliest of theirs, and the wallet on that network. Left out: they lie on several, or nobody says it. */
  readonly read?: Way['read'];
}
type Read = NonNullable<Way['read']>;
const readAt = ({ chainId, block }: Account): Read | null => (block === undefined ? null : { id: `wallet-${chainId}`, block });
const readTogether = (all: readonly Account[]): Pick<InProtected, 'read'> => {
  const reads = all.map(readAt);
  const [first] = reads;
  if (!first || reads.some((one) => one?.id !== first.id)) return {};
  return { read: { id: first.id, block: Math.min(...reads.map((one) => one!.block)) } };
};
/** At which block each of their protected accounts was read, by its address in small letters. */
export function protectedReads(get: Get): ReadonlyMap<string, Read> {
  const now = proven(get);
  return new Map(
    now && has(now)
      ? now.value.flatMap((one) => {
          const read = readAt(one);
          return read ? [[low(one.address), read] as const] : [];
        })
      : [],
  );
}
/** The exchange's clock and the network's aren't the same to the second. */
const CLOCKS_MS = 5_000;
/**
 * What the protected accounts themselves say of these withdrawals from trading: which arrived, by number. The exchange says so later, and until then a page
 * that is opened anew finds the money there and still on its way. Where no account can tell, `whole` is null, and nobody claims to know.
 */
export function landedInProtected(
  get: Get,
  going: readonly Left[],
): { readonly cameAt: ReadonlyMap<string, number>; readonly arrivals: ReadonlyMap<string, Arrival> } {
  const [cameAt, arrivals, used] = [new Map<string, number>(), new Map<string, Arrival>(), new Set<unknown>()];
  const [now, { address }] = [proven(get), get(owner)];
  const all = now && has(now) ? now.value : [];
  const { read } = readTogether(all);
  for (const one of going.toSorted((a, b) => Date.parse(a.askedAt) - Date.parse(b.askedAt))) {
    const to = one.destination === null ? undefined : all.find((each) => low(each.address) === low(one.destination));
    if (!to || one.unanswered || one.status === 'failed') continue;
    const [asked, asset] = [Date.parse(one.askedAt), coinName(one.asset)];
    const lands = one.networkFee.known ? sub(dec(one.amount) ?? ZERO, dec(one.networkFee.value) ?? ZERO) : null;
    // What came out of their own wallet is another way, and has a list of its own.
    const came = to.came?.all
      .filter((each) => !used.has(each) && each.asset === asset && low(each.from) !== low(address))
      .filter((each) => dec(each.amount) === lands && each.at >= asked - CLOCKS_MS)
      .toSorted((a, b) => a.block - b.block)[0];
    if (came) {
      used.add(came);
      cameAt.set(one.nonce, came.at);
    }
    const isWhole = lands !== null && !!to.came?.assets.includes(asset) && to.came.since <= asked - CLOCKS_MS;
    arrivals.set(one.nonce, {
      whole: { protected: isWhole && read ? read.block : null },
      // An account says it in one answer with what lies in it, so what it lists is counted there, also where another account was read a block before.
      ...(came && read ? { came: { id: 'protected', block: Math.min(came.block, read.block) } } : {}),
    });
  }
  return { cameAt, arrivals };
}
/** The last answer stands for as long as the page is open. After this long it is one of before, and the total has to say so (`stands.ts`). */
const OLD_MS = 45_000;
const AWAY = { missing: 'unread', why: 'Your protected money can’t be read right now.' } as const;
/** `hasPrice`: one of those that doesn't answer makes the sum wrong, so then nobody knows it. Null: they have no such account. */
export function inProtected(get: Get, hasPrice: (asset: string) => boolean): Answer<InProtected> | null {
  const [all, now, { address }] = [get(accounts), proven(get), get(owner)];
  if (now === null || !has(now) || !has(all)) return now as Answer<never> | null;
  if (now.late && Date.now() - now.at > OLD_MS) return AWAY;
  const coins = now.value.flatMap((one) => one.coins);
  if (coins.some((one) => one.holds === null && (one.dollar || hasPrice(one.asset)))) return AWAY;
  return {
    ...now,
    value: {
      at: now.value.map((one) => one.address),
      coins: coins.flatMap(({ asset, holds, dollar }): Coin[] =>
        holds === null || dec(holds) === ZERO
          ? []
          : [{ asset, amount: holds, sure: true, ...(dollar && !isDollar(asset) ? { each: '1' } : {}) }],
      ),
      unread: [...new Set(coins.flatMap((one) => (one.holds === null ? [one.asset] : [])))],
      unproven: (all.value ?? []).filter((one) => !isProven(one, address)).map((one) => one.address),
      ...readTogether(now.value),
    },
  };
}

/** Something that went out of a protected account, as its contract wrote it down. */
export interface PaidOut {
  readonly tx: string;
  readonly at: number;
  readonly block?: number;
  readonly account: string;
  readonly to: string;
  readonly asset: string;
  readonly amount: Dec;
  readonly network: string;
}
export interface ProtectedMoves {
  /** Where their protected money lies, in small letters. */
  readonly at: readonly string[];
  /** Their main keys, in small letters, also one that another device holds. The coins for the network's fee that go there are no payment to anybody. */
  readonly keys: readonly string[];
  readonly paid: readonly PaidOut[];
}
const NO_MOVES: ProtectedMoves = { at: [], keys: [], paid: [] };
/** For the list of what moved. While the accounts don't answer, what they were last is enough to know that money went to one of them. */
export const protectedMoves: Store<ProtectedMoves> = derive((get) => {
  const [user, now] = [get(userId), proven(get)];
  if (user === null || now === null) return NO_MOVES;
  if (!has(now)) return { ...NO_MOVES, at: memory.last(user) ?? [] };
  return {
    at: now.value.map((one) => low(one.address)),
    keys: now.value.flatMap(({ key, owner: by }) => (key === 'main' || key === 'other' || key === null ? [low(by)] : [])),
    paid: now.value.flatMap(({ address, network, happened }) =>
      happened.flatMap((one) =>
        one.what === 'pay'
          ? [
              {
                tx: low(one.tx),
                at: one.at,
                ...(one.block === undefined ? {} : { block: one.block }),
                account: low(address),
                to: low(one.to.address),
                asset: one.asset,
                amount: one.amount,
                network,
              },
            ]
          : [],
      ),
    ),
  };
});
/** Whether it is still read where their protected money lies, and this browser knows no place from before. */
export const asksWhere = (get: Get): boolean => {
  const [user, now] = [get(userId), get(accounts)];
  return !has(now) && now.missing === 'loading' && (user === null || !memory.last(user)?.length);
};

/** So long after it left, the wallet it went to can still be read as it was before. */
const LATELY_MS = 2 * 60_000;
/** What goes out of a protected account to the person's own wallet, from the moment it is signed until the wallet surely shows it. */
export function outOfProtected(get: Get, wallet: string | null): Way[] {
  const now = proven(get);
  if (!joined || wallet === null || now === null || !has(now)) return [];
  const { paid } = get(protectedMoves);
  const way = ({ tx, asset, amount }: Pick<Paying, 'tx' | 'asset' | 'amount'>) =>
    ({ id: tx, from: 'protected', to: 'wallet', asset, amount, takes: amount }) as const;
  const clock = new Map(now.value.map((one) => [low(one.address), one.now]));
  const said = paid.filter((one) => one.to === low(wallet));
  const reads = protectedReads(get);
  /** The account and what it says it paid are of one block. Beside the block of the payment that tells exactly which of the two places has it. */
  const blocks = ({ account, block }: PaidOut): Pick<Way, 'read' | 'block'> => {
    const read = reads.get(account);
    return read && block !== undefined ? { read, block } : {};
  };
  return [
    // the network counts by its own clock
    ...said
      .filter((one) => one.at > (clock.get(one.account) ?? 0) - LATELY_MS)
      .map((one): Way => ({ ...way(one), there: true, leftAt: one.at, cameAt: one.at, ...blocks(one) })),
    ...get(joined.paying)
      .filter((one) => clock.has(low(one.account)) && !said.some(({ tx }) => tx === low(one.tx)))
      .map((one): Way => ({ ...way(one), id: low(one.tx), unsaid: true })),
  ];
}
