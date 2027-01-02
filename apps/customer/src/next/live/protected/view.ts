/** What the service read from the chain, as the account's page says it: coins by name, amounts as people write them, and what a thief could take. */
import type {
  ProtectedAccountAsk,
  ProtectedAccountChange,
  ProtectedAccountToken,
  ProtectedAccountView,
} from '@intafaced/contracts/protocol-protected-account-use-procedures';
import { str, ZERO, dec } from '../../../data/decimal';
import { centsUp } from '../../base/cents.ts';
import type { Dec } from '../../plug';
import type { Account, Allowance, Coin, Deed, Happened, Someone } from '../../plug/protected';
import { isDollar } from '../money/past';

export const NATIVE = '0x0000000000000000000000000000000000000000';
export interface Token {
  readonly chainId: number;
  readonly coin: string;
  /** Null: the network's own coin. */
  readonly token: string | null;
  readonly decimals: number;
  /** Our service's setting counts it as one dollar. */
  readonly dollar?: true;
}
export const low = (address: string): string => address.toLowerCase();
export const same = (a: string | null, b: string | null): boolean => a !== null && b !== null && low(a) === low(b);

/** Exact both ways. Null: it has more digits than the coin does, or it isn't an amount above nothing. */
export function unitsOf(amount: Dec, decimals: number): bigint | null {
  const [, whole, rest = ''] = /^(\d{1,60})(?:\.(\d+))?$/.exec(amount.trim()) ?? [];
  const bare = rest.replace(/0+$/, '');
  if (whole === undefined || bare.length > decimals) return null;
  return BigInt(whole + bare.padEnd(decimals, '0'));
}
export function ofUnits(units: bigint, decimals: number): Dec {
  const text = units.toString().padStart(decimals + 1, '0'),
    rest = text.slice(text.length - decimals).replace(/0+$/, '');
  return `${text.slice(0, text.length - decimals)}${decimals > 0 && rest ? `.${rest}` : ''}`;
}

export interface Reads {
  readonly tokens: readonly Token[];
  readonly names: ReadonlyMap<string, string>;
  /** Dollars for one. Null: nobody knows. */
  readonly price: (coin: string) => Dec | null;
}
/** Each token of the account by one name that no other one has. Only what the app knows by its contract may be called a dollar. */
export function coinsBy(view: ProtectedAccountView, { tokens }: Reads): ReadonlyMap<string, { asset: string; decimals: number | null }> {
  const by = new Map<string, { asset: string; decimals: number | null }>(),
    withAddress = (name: string, at: string): string => `${name ? `${name} ` : ''}${at.slice(0, 6)}…${at.slice(-4)}`;
  for (const one of tokens) {
    const at = low(one.token ?? NATIVE),
      twice = tokens.some((x) => x.coin === one.coin && low(x.token ?? NATIVE) !== at);
    by.set(at, { asset: twice ? withAddress(one.coin, at) : one.coin, decimals: one.decimals });
  }
  for (const one of view.tokens) {
    const at = low(one.token);
    if (!by.has(at)) by.set(at, { asset: withAddress(one.symbol?.trim() ?? '', at), decimals: one.decimals });
  }
  return by;
}

const isPar = (asset: string, { tokens }: Reads): boolean => isDollar(asset) || tokens.some((one) => one.dollar && one.coin === asset);
/** In dollars. `up`: what somebody could take is never said smaller than it is. */
function worthOf(asset: string, amount: Dec, of: Reads, up = false): Dec | null {
  const much = dec(amount);
  if (much === null) return null;
  if (much === ZERO) return '0';
  const each = isPar(asset, of) ? '1' : of.price(asset);
  const one = dec(each);
  if (one === null) return null;
  // both have 18 digits behind the point
  const product = much * one,
    scale = 10n ** 18n,
    whole = product / scale + (up && product % scale > 0n ? 1n : 0n);
  return str(up ? centsUp(whole) : whole);
}
const sum = (all: readonly (Dec | null)[]): Dec | null =>
  all.reduce<Dec | null>((total, one) => (total === null || one === null ? null : str((dec(total) ?? ZERO) + (dec(one) ?? ZERO))), '0');

export interface Mine {
  /** The main key on this device. */
  readonly key: string | null;
  /** The wallet that is open here. */
  readonly wallet: string | null;
  /** Their wallets, also those that aren't open. */
  readonly wallets: readonly (string | null)[];
  /** Every key they made that this device or our service knows of. */
  readonly keys: readonly string[];
}
export function accountOf(
  { chainId, account, network }: { chainId: number; account: string; network: string },
  view: ProtectedAccountView,
  reads: Reads,
  mine: Mine,
  /** So long after the main key the everyday wallet shows that they are active, by the contract. */ keyWait?: number,
): Account | null {
  const { state } = view;
  if (!state) return null;
  const coins = coinsBy(view, reads),
    ms = (seconds: number): number => seconds * 1000,
    who = (address: string): Someone => ({ address, name: reads.names.get(low(address)) ?? null }),
    deed = (of: ProtectedAccountAsk | ProtectedAccountChange): Deed => deedOf(of, coins, who),
    rests = state.disputedUntil !== null;
  const listed = view.tokens.map((one) => coinOf(one, coins, reads, who));
  /** Of every coin so much, or all there is of it where that is less, in dollars. */
  const worth = (most: (one: ProtectedAccountToken) => string): Dec | null =>
      sum(
        view.tokens.map((one, i) => {
          const upTo = BigInt(most(one));
          if (upTo === 0n || one.holds === '0') return '0';
          const at = coins.get(low(one.token)),
            coin = listed[i];
          if (one.holds === null || !at || at.decimals === null || !coin) return null;
          const much = BigInt(one.holds) < upTo ? BigInt(one.holds) : upTo;
          return worthOf(coin.asset, ofUnits(much, at.decimals), reads, true);
        }),
      ),
    today = rests ? '0' : worth((one) => one.left),
    given = state.allowances ?? null,
    // An everyday wallet with terms has them for every coin: of one without it pays nothing.
    own = given?.filter((one) => same(one.who, state.daily)) ?? [],
    ofEveryday = (token: string): string => own.find((one) => same(one.token, token))?.left ?? '0';
  return {
    address: account,
    name: reads.names.get(low(account)) ?? null,
    network,
    chainId,
    now: ms(view.now),
    ...(view.block === undefined ? {} : { block: view.block }),
    key: same(state.owner, mine.wallet)
      ? 'wallet'
      : same(state.owner, mine.key)
        ? 'main'
        : state.next && same(state.next.owner, mine.key)
          ? 'next'
          : mine.wallets.some((one) => same(state.owner, one))
            ? 'wallet, closed'
            : mine.key === null
              ? null
              : 'other',
    owner: state.owner,
    everydayHere: same(state.daily, mine.wallet),
    everyday: state.daily,
    ...(own.length > 0
      ? {
          everydayUntil: ms(Math.max(...own.map((one) => one.until))),
          everydayFor: own.filter((one) => one.until > view.now).map((one) => amountIn(coins, one.token, '0').asset),
        }
      : {}),
    allowances:
      given
        ?.filter((one) => !own.includes(one))
        .toSorted((a, b) => a.until - b.until)
        .map((one): Allowance => {
          const of = (units: string) => amountIn(coins, one.token, units);
          return {
            who: who(one.who),
            asset: of('0').asset,
            aDay: of(one.perDay).amount,
            total: of(one.total).amount,
            left: of(one.left).amount,
            until: ms(one.until),
            only: one.payees.map(who),
          };
        }) ?? null,
    restsUntil: state.disputedUntil === null ? null : ms(state.disputedUntil),
    // The app asks for a few coins by itself. Those that aren't there and have no limit say nothing.
    coins: listed.filter((one, i) => view.tokens[i]?.holds !== '0' || one.caps.length > 0 || one.aDay !== '0'),
    inside: sum(listed.map((one) => one.worth)),
    canTake: state.daily === null || rests ? '0' : own.length > 0 ? worth((one) => ofEveryday(one.token)) : today,
    byMainKey: { today, aDay: worth((one) => one.perDay) },
    guardians: state.guardians.map(who),
    need: state.threshold,
    overrule: state.overrule,
    stand: state.stand,
    heir: state.heir
      ? {
          who: who(state.heir),
          from: ms(state.lastSeen + state.silence),
          silence: state.silence,
          opens: state.heirFrom === null ? null : ms(state.heirFrom),
          ...(keyWait === undefined || state.keySeen === undefined ? {} : { everydayShows: ms(state.keySeen + keyWait) }),
        }
      : null,
    next: state.next
      ? {
          key: state.next.owner,
          by: state.next.byGuardians ? 'guardians' : 'main key',
          from: ms(state.next.from),
          until: ms(state.next.until),
          overrules: state.next.overrules,
          yours: mine.keys.some((one) => same(one, state.next?.owner ?? null)),
        }
      : null,
    waiting: view.waiting.map((one) => ({
      id: one.id,
      deed: deed(one.asked),
      from: ms(one.from),
      until: ms(one.until),
      ...(one.since === undefined ? {} : { since: ms(one.since) }),
      ...(one.agreedBy === undefined ? {} : { agreed: who(one.agreedBy) }),
    })),
    ...(view.came && view.block !== undefined
      ? {
          came: {
            since: ms(view.came.since),
            assets: view.came.tokens.map((token) => amountIn(coins, token, '0').asset),
            all: view.came.all.map(({ token, from, amount, at, tx, block }) => ({
              ...amountIn(coins, token, amount),
              from,
              at: ms(at),
              tx,
              block,
            })),
          },
        }
      : {}),
    happened: view.changes.map((one) => happenedOf(one, deed)),
    whole: view.whole,
  };
}

type Coins = ReturnType<typeof coinsBy>;
type Who = (address: string) => Someone;
export const smallest = (name: string): string => `smallest units of ${name}`;
/** An amount whose digits nobody knows isn't guessed at: it is written in its smallest units, and says so. */
const amountIn = (coins: Coins, token: string, units: string): { asset: string; amount: Dec } => {
  const at = coins.get(low(token)),
    name = at?.asset ?? `${low(token).slice(0, 6)}…${low(token).slice(-4)}`;
  return at && at.decimals !== null
    ? { asset: name, amount: ofUnits(BigInt(units), at.decimals) }
    : { asset: smallest(name), amount: units };
};
function coinOf(one: ProtectedAccountToken, coins: Coins, reads: Reads, who: Who): Coin {
  const of = (units: string) => amountIn(coins, one.token, units),
    { asset } = of('0'),
    holds = one.holds === null ? null : of(one.holds).amount;
  return {
    asset,
    holds,
    worth: holds === null ? null : worthOf(asset, holds, reads),
    ...(isPar(asset, reads) ? { dollar: true as const } : {}),
    aDay: of(one.perDay).amount,
    perPayee: of(one.perPayee).amount,
    left: of(one.left).amount,
    caps: one.caps.map((cap) => ({ payee: who(cap.payee), aDay: of(cap.perDay).amount })),
  };
}
function deedOf(one: ProtectedAccountAsk | ProtectedAccountChange, coins: Coins, who: Who): Deed {
  switch (one.what) {
    case 'pay':
    case 'paid':
      return { what: 'pay', ...amountIn(coins, one.token, one.amount), to: who(one.to) };
    case 'limit': {
      const { asset, amount: aDay } = amountIn(coins, one.token, one.perDay);
      return { what: 'limit', asset, aDay, perPayee: amountIn(coins, one.token, one.perPayee).amount };
    }
    case 'cap': {
      const { asset, amount: aDay } = amountIn(coins, one.token, one.perDay);
      return { what: 'cap', asset, payee: who(one.payee), aDay };
    }
    case 'guardians':
      return { what: 'guardians', guardians: one.guardians.map(who), need: one.threshold, overrule: one.overrule };
    case 'heir':
      return { what: 'heir', heir: one.heir === null ? null : who(one.heir), silence: one.silence };
    case 'owner':
      return { what: 'main key', to: one.owner };
    case 'leave':
      return { what: 'leave', to: one.to };
    default:
      return { what: 'unknown' };
  }
}
function happenedOf(one: ProtectedAccountChange, deed: (of: ProtectedAccountAsk | ProtectedAccountChange) => Deed): Happened {
  const when = { at: one.at * 1000, tx: one.tx, ...(one.block === undefined ? {} : { block: one.block }) };
  switch (one.what) {
    case 'made':
      return { what: 'made', who: one.owner, ...when };
    case 'daily':
      return { what: 'everyday', who: one.daily, ...when };
    case 'asked':
      return { what: 'asked', asked: deed(one.asked), ...when };
    case 'stopped':
      return { what: 'stopped', until: one.until === null ? null : one.until * 1000, ...when };
    case 'stopped all':
      return { what: 'stopped all', who: one.by, ...when };
    case 'allowed':
      return { what: 'allowed', who: one.who, ...when };
    case 'cleared':
      return { what: 'begun anew', ...when };
    case 'named':
      return { what: 'new key named', who: one.owner, by: one.byGuardians ? 'guardians' : 'main key', overrules: one.overrules, ...when };
    case 'heir waits':
      return { what: 'heir waits', who: one.heir, ...when };
    case 'taken':
      return { what: 'taken', who: one.owner, ...when };
    default:
      return { ...deed(one), ...when };
  }
}
