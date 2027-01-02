/**
 * A protected account, joined to its service. What gives the account orders is a transaction of the person's own key: the main key, worked out of a passkey
 * for that one signature (`features/protocol/protected-account/main-key.ts`), or the wallet that is open here. Our service only reads the chain and hands
 * on what was signed.
 *
 * One press is one transaction. What went out is kept with its number before it goes: while nobody knows what became of it the next one takes the same
 * number, and a network takes a number once. The main key itself is never in anything here that is kept, logged or sent (`key-stays.test.ts`).
 */
import type { ProtectedAccountPlace } from '@intafaced/contracts/protocol-protected-account-procedures';
import type { ProtectedAccountCheck, ProtectedAccountView } from '@intafaced/contracts/protocol-protected-account-use-procedures';
import { nativeCurrency, networkLabel, type SignRequest, type SignResult } from '../../../features/protocol/plain';
import {
  canHoldMainKey,
  findMainKey,
  makeMainKey,
  withMainKey,
  type MainKeyHere,
  type MainKeyResult,
} from '../../../features/protocol/protected-account/main-key';
import { createProtectedAccountApi, type KeyShown } from '../../../features/protocol/protected-account/protected-account-api';
import type { KeeperCall, Start, Terms } from '../../../features/protocol/protected-account/keeper-viem';
import { peopleWalletSchema } from '@intafaced/personal-pay-contract';
import type { ApiClient, ApiResult } from '../../../shared/api';
import { round } from '../../base/dec';
import { closedWords, everydayShows, ONLY_MAIN_SHOWS, paysDaily, UNWARNED } from '../../base/protected-said';
import type { Dec, Known, Live, Refused } from '../../plug';
import type {
  Account,
  Asked,
  Draft,
  Found,
  Helped,
  MainKey,
  Offer,
  Protected,
  ProtectedOrder,
  ProtectedOutcome,
  ProtectedReviewed,
  Request,
  Settings,
} from '../../plug/protected';
import type { Paying } from '../money/protected';
import type { Became, Next, Node, Pay, Waits } from '../moves/sending/send';
import { cell } from '../cell';
import type { Reading } from '../services';
import { all, derive, has, live, LOADING, map, perKey, type Answer, type Get, type Store } from '../store';
import { problemOf, readAddress } from './check';
import { accountOf, coinsBy, low, NATIVE, ofUnits, same, smallest, unitsOf, type Mine, type Reads, type Token } from './view';
import {
  ASKED_ANEW,
  WENT_IN,
  NO_ALLOWANCE,
  NOT_FOUND_OUT,
  EVERYDAY_OVER,
  toldTo,
  BROUGHT,
  BUSY,
  CLAIMED,
  KEY_WORDS,
  LATE,
  nobodyOf,
  MOVED_ON,
  NOT_SAID,
  NOT_SHOWN,
  elsewhereOf,
  ONLY_SIGNS,
  BEGINS_LATER,
  NOT_KNOWN,
  NOT_EVERYDAY,
  DEARER,
  OTHER_NAME,
  UNLIKE,
  no,
  HEIR_AGREES_NOT,
  NO_FRIEND,
  NO_HEIR_YET,
  NO_WALLET,
  NOT_HERE,
  OTHER,
  GAVE_WAY,
  HELD_BACK,
  meaning,
  overruled,
  refusalOf,
  resting,
  SENDING,
  STILL_OUT,
  STILL_OUT_OF_WALLET,
  stillSends,
  UNREAD,
  WHOSE_UNREAD,
  whyNot,
  whyShut,
} from './words';

const WHERE_MS = 300_000;
const FOLLOWED_MS = 60_000;
const LOOK_MS = 8_000;
const FUEL_MS = 60_000;
/** A review is of the moment: fees and limits change. */
const REVIEW_MS = 240_000;
const STEP_MS = 1500;
const LOOKS = 60;
/** What was handed in and isn't seen anywhere is handed in once more: the same signature can only go in once. */
const AGAIN_EVERY = 6;
const DAY = 86_400;
/**
 * Guardians sign for at most seven days ahead, and up to one is left for clocks and for whoever hands it in. It ends with a day, so whoever asks a second
 * time on that day, after a sign-out too, sends the same link, and what friends signed counts together.
 */
const asksUntil = (now: number): number => (Math.floor(now / DAY) + 6) * DAY;
/**
 * Nothing is left to sign: what they ask for was handed in, or that key has the account and no claim of friends stands against it. One that goes around
 * the old main key is still asked for while a claim that this key can stop is in.
 */
const isSettled = (state: ProtectedAccountView['state'], { newKey, overrules }: Request): boolean => {
  const next = state?.next?.byGuardians ? state.next : null;
  return same(state?.owner ?? null, newKey) ? next === null : next !== null && same(next.owner, newKey) && (next.overrules || !overrules);
};
/** The request as the service and the contract name it. */
const input = ({ chainId, account, newKey, overrules, until }: Request) => ({
  chainId,
  account,
  newOwner: newKey,
  overrules,
  deadline: until,
});
/** So much is left with the main key after the one thing is paid, so that it can still stop something when no wallet is left to pay for it. */
const SPARE = 4n;
/** What giving it takes at the most, with room for the place of something that hangs. */
const GIVING_GAS = 60_000n;
/** A stop takes about twice what a sign of life takes, which is what is asked, because during a claim the network may refuse the stop. Two of them. */
const STOPS = 4n;
const AWAY = 'It can’t be read right now.';
const FIRST: Answer<never> = { missing: 'unread', why: 'Sign in to see it.' };

type Chain = typeof import('../../../features/protocol/protected-account/keeper-viem');
/** `look`: takes what another tab wrote since. */
type Keeps<T> = { read(): Known<T>; watch(tell: () => void): () => void; set(next: T): void; look?(): void };
type Ready = Extract<ProtectedAccountPlace, { state: 'ready' }>;
/** Sent, and nobody has said yet what became of it. */
export interface Flight {
  readonly from: string;
  readonly chainId: number;
  readonly nonce: number;
  /** Null: the wallet had it and never said whether it sent it. */
  readonly hash: string | null;
  readonly data: string;
  /** Out of the everyday wallet: where it went and with how much, so that somebody can say what became of it. */
  readonly to?: string;
  readonly value?: string;
  /** What it takes out of somebody's account, and the same payments that were there before it: any other one is this one. */
  readonly takes?: Takes & { readonly had: readonly string[] };
}
/** One payment out of a protected account, as the contract writes it down. */
type Takes = Readonly<Record<'account' | 'by' | 'token' | 'to' | 'amount', string>>;
export interface ProtectedDeps {
  readonly api: () => Pick<ApiClient, 'call' | 'scopedRest'>;
  readonly userId: Store<string | null>;
  /** The wallet of this person, also while it isn't open. */
  readonly everyday: Store<string | null>;
  /** The one that is open in this tab, in lower case. */
  readonly wallet: Store<string | null>;
  /** Whether that one can send, and not only sign. */
  readonly sends: Store<boolean>;
  /** Whether we made that one with them. It goes through our service, so it is where our service is. */
  readonly made: (address: string) => boolean;
  /** Whether they brought the one that is open here. Null: none is open, or nobody has said yet which one we made. */
  readonly brought: Store<boolean | null>;
  /** The number of the network it is on now. */
  readonly on: Store<number | null>;
  /** Who answers for that network right now, without asking the wallet to go there. */
  readonly node: (address: string, chainId: number) => Node | null;
  readonly sign: (request: SignRequest, chainId: number) => Promise<SignResult>;
  readonly pay: Pay;
  /** The number that the next one out of that wallet takes, and whether something can still go in beside it. */
  readonly next: Next;
  readonly waits: Waits;
  /** What became of one that went out of that wallet. */
  readonly became: Became;
  /** Whether `pay` can take the place of what hangs under a number of that wallet (`urgent`). Where it can't, a stop comes right behind it. */
  readonly paysAhead: (address: string) => boolean;
  /** Who answers for that network, after the wallet was asked to go there. */
  readonly reach: (address: string, chainId: number) => Promise<Node | null>;
  readonly alone: <T>(owner: string, work: () => Promise<T>) => Promise<{ done: T } | null>;
  readonly read: <T>(key: string, load: (signal: AbortSignal) => Promise<ApiResult<T>>, everyMs: number) => Store<Reading<T>>;
  readonly again: (...keys: string[]) => void;
  /** Something came into the wallet by our service. */
  readonly filled?: () => void;
  readonly tokens: Store<readonly Token[]>;
  readonly price: Store<(coin: string) => Dec | null>;
  readonly key: Keeps<MainKeyHere | null>;
  /** What that key signed so that our service warns this person. It opens nothing. */
  readonly shown: Keeps<(KeyShown & Pick<Ready, 'chainId' | 'keeper'>) | null>;
  /**
   * What the person calls addresses, by address in small letters. It is kept with their account and not on this device: whoever loses the phone with the
   * main key on it has to know whom to call.
   */
  readonly names: Store<ReadonlyMap<string, string>>;
  readonly call: (address: string, name: string) => Promise<unknown>;
  /** Whether payments between people run here, whose service knows where somebody's wallet is. */
  readonly byName: Store<boolean>;
  /** Accounts they said are theirs while nothing shows it: for the pages that bring somebody back, and for nothing else. */
  readonly theirs: Keeps<readonly string[]>;
  readonly draft: Keeps<Draft | null>;
  readonly requests: Keeps<readonly Request[]>;
  readonly flights: Keeps<readonly Flight[]>;
  readonly chain?: () => Promise<Chain>;
  /** For tests: the contract on each network where money has value. */
  readonly contracts?: Readonly<Record<number, string>>;
  readonly wait?: (ms: number) => Promise<void>;
}
/** `paying`: what is on its way out of an account to the person's own wallet, for whoever counts all their money. */
export interface ProtectedEngine extends Protected {
  readonly paying: Live<readonly Paying[]>;
}
interface Sealed {
  readonly order: ProtectedOrder;
  readonly user: string;
  readonly at: Ready;
  readonly from: string;
  readonly data: `0x${string}`;
  /** The number it would have had when it was looked at. */
  readonly nonce: number;
  /** What sending it took when it was looked at. */
  readonly good: Extract<ProtectedAccountCheck, { is: 'good' }>;
  /** What the review said, in the network's smallest coins: the fee and what the everyday wallet gives for it. Never more than that leaves. */
  readonly most: { readonly fee: bigint; readonly gift: bigint };
  /** It takes this out for the person's own wallet. */
  readonly pays: Omit<Paying, 'tx'> | null;
  /** It takes this by an allowance, with a wallet that they brought. */
  readonly takes: Takes | null;
  going: Promise<ProtectedOutcome> | null;
  /** The transaction that carries it out. */
  tx: string | null;
  /** Whether the network has it. */
  readonly out: { readonly is: Promise<boolean>; done(is: boolean): void };
}
/** Something that is waited for by whoever wants to, and happens once. */
function signal(): Sealed['out'] {
  let done: Sealed['out']['done'] = () => undefined;
  const is = new Promise<boolean>((resolve) => void (done = resolve));
  return { is, done: (went) => done(went) };
}
/** So much as the contract can count. */
const ALL = (1n << 128n) - 1n;
/** A friend's yes that hasn't landed by then counts for nothing any more. */
const AGREES_FOR_S = 3_600;
/** What the account may wait with, so that the same thing has to be confirmed a second time. */
const TWICE: ReadonlySet<ProtectedOrder['do']> = new Set(['pay', 'finish', 'limit', 'cap', 'guardians', 'heir', 'move key', 'leave']);
/** What our service surely didn't hand in. Any other answer may have come after it did. */
const NOT_TAKEN: ReadonlySet<string> = new Set([
  'protocol.protected_account_call_refused',
  'protocol.protected_account_too_many',
  'protocol.protected_account_still_out',
  'protocol.protected_account_fee_too_low',
  BROUGHT.refused,
  NO_HEIR_YET.refused,
  WHOSE_UNREAD.refused,
  GAVE_WAY,
  ...HELD_BACK,
]);
/** What our service hands in no more, whoever asks: an account was frozen, or a stop took its place. */
const NO_MORE: ReadonlySet<string> = new Set([...HELD_BACK, GAVE_WAY]);
/**
 * The contract on each network where money has value. An owner writes it here once it was looked at from outside. Without it nothing is signed there,
 * whatever our service names. On a network whose coins are worth nothing the contract is made anew each time, so the service names it.
 */
const CONTRACTS: Readonly<Record<number, string>> = {};
const trusted = ({ chainId, keeper }: Ready, written: Readonly<Record<number, string>>): boolean =>
  written[chainId] === undefined ? networkLabel(chainId).cashless : same(written[chainId], keeper);
/** `slowWait()`. A wait of the contract can't change once it stands, so whoever answers with the same one looks at the same contract. */
export const SLOW_WAIT = '0x64a991cb';
/** Whether what a wallet sends arrives where our service looks. Null: its node didn't say. */
async function isHere(node: Node, { keeper, waits }: Ready): Promise<boolean | null> {
  const said = await node('eth_call', [{ to: keeper, data: SLOW_WAIT }, 'latest']).catch(() => null);
  if (typeof said !== 'string' || !/^0x[0-9a-f]*$/i.test(said)) return null;
  return said.length > 2 && BigInt(said) === BigInt(waits.slow);
}
/** What waits, as the call that asked for it. Null: this app doesn't know what it is, and signs nothing it can't name. */
function callOf(asked: ProtectedAccountView['waiting'][number]['asked'], safe: string): KeeperCall | null {
  switch (asked.what) {
    case 'pay':
      return { do: 'pay slowly', safe, token: asked.token, to: asked.to, amount: BigInt(asked.amount) };
    case 'limit':
      return { do: 'limit', safe, token: asked.token, perDay: BigInt(asked.perDay), perPayee: BigInt(asked.perPayee) };
    case 'cap':
      return { do: 'cap', safe, token: asked.token, payee: asked.payee, perDay: BigInt(asked.perDay) };
    case 'guardians':
      return { do: 'guardians', safe, guardians: asked.guardians, threshold: asked.threshold, overrule: asked.overrule };
    case 'heir':
      return { do: 'heir', safe, heir: asked.heir, silence: asked.silence };
    case 'owner':
      return { do: 'owner', safe, owner: asked.owner };
    case 'leave':
      return { do: 'leave', safe, to: asked.to };
    case 'unknown':
      return null;
  }
}
const refuse = ({ refused, words }: Refused): ProtectedOutcome => ({ result: 'refused', code: refused, words });
const answer = <T>(one: Reading<T>): Answer<T> =>
  one.data !== null
    ? { value: one.data, at: one.at, ...(one.failure ? { late: true } : {}) }
    : one.failure
      ? { missing: 'unread', why: AWAY }
      : LOADING;
const valueOf = <T>(one: Known<T>): T | null => ('value' in one ? one.value : null);

export function createProtected(deps: ProtectedDeps): ProtectedEngine {
  const { userId, wallet, names, flights } = deps,
    chain = deps.chain ?? (() => import('../../../features/protocol/protected-account/keeper-viem')),
    wait = deps.wait ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms))),
    api = () => createProtectedAccountApi(deps.api()),
    sealed = new WeakMap<ProtectedReviewed, Sealed>(),
    paying = cell<readonly Paying[]>({ is: 'known', value: [], at: 0 }),
    /** The new account of this moment. Null as its address: our service is still being told. Else it took it, whatever its last list says. */
    newest = cell<{ readonly user: string; readonly account: string | null } | null>({
      is: 'known',
      value: null,
      at: 0,
    }),
    goesOut = (one: Sealed, tx: string): void => {
      one.tx = tx;
      if (one.pays) paying.set({ is: 'known', value: [{ ...one.pays, tx }, ...(valueOf(paying.read()) ?? [])].slice(0, 8), at: 0 });
    };

  // ---- what is read
  const whereKey = (user: string) => `next-protected-where:${user}`,
    followedKey = (user: string) => `next-protected-followed:${user}`,
    askingKey = (user: string, chainId: number, key: string) => `next-protected-asking:${user}:${chainId}:${low(key)}`,
    standsKey = (address: string, { chainId, keeper }: Ready) => `next-protected-stands:${address}:${chainId}:${low(keeper)}`,
    lookKey = (user: string, tokens: readonly string[], chainId: number, account: string) =>
      `next-protected-look:${user}:${chainId}:${low(account)}:${tokens.join()}`;
  const open = (one: ProtectedAccountPlace): one is Ready => one.state === 'ready' && trusted(one, deps.contracts ?? CONTRACTS);
  const places = derive((get): Answer<readonly ProtectedAccountPlace[]> => {
    const user = get(userId);
    if (user === null) return FIRST;
    const now = answer(get(deps.read(whereKey(user), (signal) => api().where(signal), WHERE_MS)));
    return 'missing' in now && now.missing === 'unread' ? { ...now, why: NOT_SAID } : map(now, (all) => all.places);
  });
  const place = derive((get): Answer<Ready | null> => map(get(places), (all) => all.find(open) ?? null));
  /** The dollars of that network as the service names them, its own coin, and what else the app knows there by its contract. Each once. */
  const known = (get: Get, chainId: number): Token[] => {
    const at = get(place),
      gas = nativeCurrency(chainId)?.symbol,
      dollars = has(at) && at.value?.chainId === chainId ? at.value.dollars : [],
      all: readonly Token[] = [
        ...get(deps.tokens).filter((one) => one.chainId === chainId),
        ...dollars.map(({ token, symbol, decimals }) => ({ chainId, coin: symbol, token, decimals })),
        ...(gas ? [{ chainId, coin: gas, token: null, decimals: 18 }] : []),
      ],
      isDollar = (one: Token): boolean => dollars.some(({ token }) => same(token, one.token));
    return [...new Map(all.toReversed().map((one) => [low(one.token ?? NATIVE), one])).values()]
      .map((one) => (isDollar(one) ? { ...one, dollar: true as const } : one))
      .toSorted((a, b) => Number(isDollar(b)) - Number(isDollar(a)));
  };
  const look = (get: Get, user: string, chainId: number, account: string): Answer<ProtectedAccountView> => {
    const tokens = known(get, chainId)
      .map((one) => low(one.token ?? NATIVE))
      .slice(0, 10);
    const load = async (signal: AbortSignal) => {
      // A key that was made in another tab is this person's too, and whoever isn't told so reads that a stranger claims their account.
      for (const kept of [deps.key, deps.shown, deps.requests, deps.theirs]) kept.look?.();
      const now = await api().look({ chainId, account, tokens }, signal);
      return now.ok ? { ...now, data: { ...now.data, asOf: new Date().toISOString() } } : now;
    };
    return answer(get(deps.read(lookKey(user, tokens, chainId, account), load, LOOK_MS)));
  };
  /** Only one that was made here, at this address: a passkey answers nowhere else. */
  const here = (get: Get): MainKeyHere | null => {
    const now = valueOf(get(deps.key));
    return now?.host === location.hostname ? now : null;
  };
  const held = (get: Get, user: string, chainId: number, owner: string): Answer<{ accounts: string[] }> =>
    answer(get(deps.read(`next-protected-held:${user}:${chainId}:${low(owner)}`, () => api().held(chainId, owner), FOLLOWED_MS)));
  const reads = (get: Get, chainId: number): Reads => ({
    tokens: known(get, chainId),
    names: get(names),
    price: get(deps.price),
  });
  /** This person's wallets, also while they aren't open. */
  const wallets = (get: Get): readonly (string | null)[] => [get(wallet), get(deps.everyday)];
  /** The wallet that is open here is on another network that goes by the same name. Null: it isn't, or nobody knows it yet. */
  const strays = (get: Get): Refused | null => {
    const [open, at] = [get(wallet), get(place)];
    if (open === null || deps.made(open) || !has(at) || !at.value || get(deps.on) !== at.value.chainId) return null;
    const { value } = at,
      { chainId } = value,
      load = async (): Promise<ApiResult<boolean>> => {
        const node = deps.node(open, chainId),
          is = node && (await isHere(node, value));
        return is === null ? { ok: false, reason: 'unreachable', message: UNREAD.words } : { ok: true, data: is };
      };
    return get(deps.read(standsKey(open, value), load, WHERE_MS)).data === false ? elsewhereOf(networkLabel(chainId).name) : null;
  };
  const sendsHere = (get: Get): boolean => get(deps.sends) && !strays(get);
  /** Why it can't, once it is known that it can't. */
  const cantSend = (): Refused => strays((one) => one.read()) ?? ONLY_SIGNS;
  /**
   * The one rule for everything that begins: only with the everyday wallet, open here, and only while it sends. Whoever began with one that signs and
   * nothing more has money in there and no way to it. One that isn't open can't be asked, and nobody guesses. Null: it can begin.
   */
  const notYet = (get: Get): Refused | null => {
    const open = get(wallet),
      // Said before anything about its network: there is nothing they could change about it.
      brought = open === null || lets(get, 'brought wallet') ? false : get(deps.brought);
    if (brought) return BROUGHT;
    const stray = strays(get);
    if (stray) return stray;
    if (open === null || !same(open, get(deps.everyday))) return NOT_KNOWN;
    return brought === null ? WHOSE_UNREAD : get(deps.sends) ? null : BEGINS_LATER;
  };
  /** What our service lets an account go with besides the wallet we made. It refuses the rest itself, whatever a page says. */
  const lets = (get: Get, what: NonNullable<Ready['lets']>[number]): boolean => {
    const at = get(place);
    return has(at) && at.value?.lets?.includes(what) === true;
  };
  /** Why this can't begin now. Null: it begins nothing, or it can. */
  const heldUp = (order: ProtectedOrder): Refused | null => {
    const get: Get = (one) => one.read(),
      asHeir = order.do === 'inherit' || (order.do === 'take' && order.as === 'heir');
    return asHeir && !lets(get, 'heir') ? NO_HEIR_YET : begins(order) ? notYet(get) : null;
  };
  /** The same asked now, right before something begins or leaves: the wallet goes to that network first, and may have changed since. */
  async function straysNow(from: string | null): Promise<Refused | null> {
    const at = place.read();
    if (from === null || deps.made(from) || !has(at) || !at.value) return null;
    const { chainId } = at.value,
      node = await deps.reach(from, chainId),
      is = node && (await isHere(node, at.value));
    // The page says it from now on, and not only this answer.
    if (is === false) deps.again(standsKey(from, at.value));
    return is ? null : is === false ? elsewhereOf(networkLabel(chainId).name) : UNREAD;
  }
  /** What shows the main key on this device to our service. Null: it hasn't signed that for whoever is signed in and this contract. */
  const shownHere = (get: Get): KeyShown | null => {
    const [one, at] = [valueOf(get(deps.shown)), get(place)],
      now = has(at) ? at.value : null;
    return one && now && same(one.key, here(get)?.address ?? null) && one.chainId === now.chainId && same(one.keeper, now.keeper)
      ? { key: one.key, signature: one.signature }
      : null;
  };
  /** What this device asked, and what its key asked and this browser forgot. The newest for each account. `whole`: nothing of it went unread. */
  const askedAll = derive((get): { readonly list: readonly Request[]; readonly whole: boolean } => {
    const kept = valueOf(get(deps.requests)) ?? [],
      [user, at, shown] = [get(userId), get(place), shownHere(get)],
      unread = { list: kept, whole: false };
    // Without a key here there is nothing that our service could know of it.
    if (user === null || !shown || !has(at) || !at.value) return { list: kept, whole: here(get) === null };
    const { chainId } = at.value,
      load = () => api().asking(chainId, shown),
      found = answer(get(deps.read(askingKey(user, chainId, shown.key), load, FOLLOWED_MS)));
    if (!has(found)) return unread;
    const all = [
      ...kept,
      ...found.value.requests.map(({ account, overrules, deadline }): Request => ({
        chainId,
        account,
        newKey: shown.key,
        overrules,
        until: deadline,
      })),
    ].toSorted((a, b) => b.until - a.until);
    return { list: all.filter((one, i) => all.findIndex((x) => same(x.account, one.account)) === i), whole: !found.late };
  });
  const asks = derive((get): readonly Request[] => get(askedAll).list);
  /** `keys`: those they showed for this account. */
  const mineNow = (get: Get, account: string, keys: readonly string[]): Mine => {
    const key = here(get)?.address ?? null,
      all = wallets(get);
    return {
      key,
      wallet: get(wallet),
      wallets: all,
      keys: [key, ...all, ...keys, ...get(asks).flatMap((one) => (same(one.account, account) ? [one.newKey] : []))].filter(
        (one) => one !== null,
      ),
    };
  };
  /** Whatever can own an account of theirs: the main key on this device, and after an inheritance a wallet. Each once. */
  const owners = (get: Get): readonly string[] => [
    ...new Set([here(get)?.address ?? null, ...wallets(get)].flatMap((one) => (one === null ? [] : [low(one)]))),
  ];

  /** What they said is theirs, by typing it or by asking the friends of it. */
  const said = (get: Get): readonly string[] => [...(valueOf(get(deps.theirs)) ?? []), ...get(asks).map((one) => one.account)];
  /** Everything this person follows, holds or named, theirs and other people's. */
  const every = derive((get): Answer<Seen[]> => {
    const user = get(userId),
      at = get(place);
    if (user === null) return FIRST;
    if (!has(at)) return at;
    if (at.value === null) return { ...at, value: [] };
    const { chainId } = at.value,
      followed = answer(get(deps.read(followedKey(user), (signal) => api().followed(signal), FOLLOWED_MS))),
      // One that was made while this page was closed or lost its answer isn't followed yet, and the chain still knows whose it is.
      own = all(
        owners(get).map((one) => held(get, user, chainId, one)),
        (...some) => some.flatMap(({ accounts }) => accounts),
      );
    if (!has(followed)) return followed;
    if (!has(own)) return own;
    const follows = followed.value.accounts.filter((one) => one.chainId === chainId),
      addresses = [...new Map([...own.value, ...follows.map((one) => one.account), ...said(get)].map((one) => [low(one), one])).values()];
    const network = networkLabel(chainId).name,
      young = valueOf(get(newest)),
      // With the main key here the service has to know by that very key whose it is. By an older one it warns them only until it sees that the account names
      // it no more, and their other devices don't know it for theirs.
      isUnwarned = ({ key, address, owner, everyday }: Account): boolean =>
        ((key !== null && key !== 'other') || wallets(get).some((x) => same(everyday, x))) &&
        !follows.some((x) => same(x.account, address) && (key !== 'main' || same(x.own, owner))) &&
        !(young?.user === user && (young.account === null || same(young.account, address)));
    return map(
      all(
        addresses.map((one) => map(look(get, user, chainId, one), (view) => ({ one, view }))),
        (...views) => views,
      ),
      (views) =>
        views.flatMap(({ one, view }) => {
          const list = follows.find((x) => same(x.account, one)),
            keys = list?.keys ?? [],
            account = accountOf(
              { chainId, account: one, network },
              view,
              reads(get, chainId),
              mineNow(get, one, keys),
              at.value?.waits.key,
            );
          return account
            ? [
                {
                  account: {
                    ...account,
                    ...(isUnwarned(account) ? { unwarned: true as const } : {}),
                    ...(same(list?.own ?? null, account.owner) ? { proven: true as const } : {}),
                  },
                  view,
                  own: list?.own ?? null,
                  listed: list !== undefined,
                },
              ]
            : [];
        }),
    );
  });
  /** `listed`: our service has it on their list, and warns them about it. `own`: the key by which they said there that it is theirs. */
  type Seen = {
    readonly account: Account;
    readonly view: ProtectedAccountView;
    readonly own: string | null;
    readonly listed: boolean;
  };
  /** They asked its friends on this device to bring it back, and those named the very key that they made for it. */
  const comesBack = (get: Get, { address, next }: Account): boolean =>
    (valueOf(get(deps.requests)) ?? []).some((one) => same(one.account, address) && same(one.newKey, next?.key ?? null));
  /**
   * What shows that an account is theirs, the strongest first: its key or wallet here, a key that they showed for this very account on any device, or
   * their own request to be brought back. Null: nothing does. What an account names by itself, a wallet for every day, a friend, an heir or a next key, is
   * its owner's to choose, so it shows nothing. Neither does their list, because somebody else can have put it there.
   */
  const ownBy = (get: Get, { account: one, own }: Seen): number | null =>
    one.key === 'main' || one.key === 'wallet' || one.key === 'wallet, closed'
      ? 0
      : same(one.owner, own)
        ? 1
        : comesBack(get, one)
          ? 2
          : null;
  /**
   * Null: it is their own, or neither names them nor is on their list. Whatever is on it stands here at least, also when it names nobody of theirs:
   * somebody else can have put it there, and what no page shows nobody takes off.
   */
  const helps = (get: Get, seen: Seen): Pick<Helped, 'guardian' | 'heir' | 'may'> | null => {
    const theirs = (address: string | null): boolean => wallets(get).some((x) => same(address, x)),
      { account: one } = seen,
      as = { guardian: one.guardians.some((g) => theirs(g.address)), heir: theirs(one.heir?.who.address ?? null) },
      may = one.allowances?.filter(({ who }) => theirs(who.address)) ?? [];
    return ownBy(get, seen) === null && (as.guardian || as.heir || may.length > 0 || seen.listed) ? { ...as, may } : null;
  };
  const namesThem = (as: Pick<Helped, 'guardian' | 'heir' | 'may'> | null): boolean =>
    as !== null && (as.guardian || as.heir || as.may.length > 0);
  /** Theirs, the one first that the most shows it of. */
  const mine = derive((get): Answer<readonly Seen[]> =>
    map(get(every), (list) => {
      const own = list.flatMap((one) => {
        const by = ownBy(get, one);
        return by === null ? [] : [{ one, by }];
      });
      return own.toSorted((a, b) => a.by - b.by).map(({ one }) => one);
    }),
  );
  const looked = derive((get): Answer<readonly Seen[]> =>
    map(get(every), (list) =>
      list.filter(
        (one) => ownBy(get, one) === null && !namesThem(helps(get, one)) && said(get).some((address) => same(address, one.account.address)),
      ),
    ),
  );
  const oneOf = <T extends { readonly account: Account }>(all: readonly T[], address: string): T | null =>
    all.find(({ account }) => same(account.address, address)) ?? null;
  const requestFor = (account: string): Request | null => asks.read().find((one) => same(one.account, account)) ?? null;
  const keepRequest = (account: string, next: Request | null): void =>
    deps.requests.set(
      [...(next ? [next] : []), ...(valueOf(deps.requests.read()) ?? []).filter((one) => !same(one.account, account))].slice(0, 8),
    );
  const about = (get: Get): string => `${get(userId)}:${get(wallet)}`;
  const shown = (one: MainKeyHere): MainKey => ({ address: one.address, copied: one.copied, made: one.made });

  /** Our service warns them by the key they showed, whatever becomes of their wallets, and their other devices know by it whose the account is. */
  async function warnMe(account: string): Promise<boolean> {
    const get: Get = (one) => one.read(),
      [at, shown, now] = [place.read(), shownHere(get), every.read()];
    if (!shown || !has(at) || !at.value) return false;
    if (has(now) && same(oneOf(now.value, account)?.own ?? null, shown.key)) return true;
    const user = userId.read(),
      took = (await api().follow({ chainId: at.value.chainId, account, shown })).ok;
    if (took && user !== null && userId.read() === user) justTook(user, account, shown.key);
    return took;
  }
  /**
   * Follows an account that names the wallet which is open here. A wallet that somebody only connected in this browser is unknown to our service, so it
   * signs once whose it is, and nobody is asked for that who doesn't have to be.
   */
  async function followAs(user: string, { chainId, keeper }: Pick<Ready, 'chainId' | 'keeper'>, account: string) {
    const first = await api().follow({ chainId, account }),
      key = wallet.read();
    if (first.ok || first.code !== 'protocol.protected_account_not_in_it' || key === null || userId.read() !== user) return first;
    return (await showWallet(user, { chainId, keeper }, account, key)) ?? first;
  }
  /** The wallet that is open here signs whose it is, for that one account. Null: it didn't. */
  async function showWallet(user: string, { chainId, keeper }: Pick<Ready, 'chainId' | 'keeper'>, account: string, key: string) {
    const typedData = (await chain()).warnAsked({ chainId, keeper, person: user }),
      out = await deps.sign({ kind: 'typedData', typedData }, chainId);
    if (out.status !== 'signed' || userId.read() !== user) return null;
    return api().follow({ chainId, account, shown: { key, signature: out.signature } });
  }
  function refresh(): void {
    const user = userId.read(),
      at = place.read();
    if (user === null || !has(at) || !at.value) return;
    const { chainId } = at.value,
      open = wallet.read(),
      get: Get = (one) => one.read(),
      tokens = known(get, chainId)
        .map((one) => low(one.token ?? NATIVE))
        .slice(0, 10),
      now = every.read();
    deps.again(
      followedKey(user),
      ...(open === null || deps.made(open) ? [] : [standsKey(open, at.value)]),
      ...owners(get).map((one) => `next-protected-held:${user}:${chainId}:${one}`),
      ...(shownHere(get) ? [askingKey(user, chainId, here(get)?.address ?? '')] : []),
      ...(has(now) ? now.value.map(({ account }) => lookKey(user, tokens, chainId, account.address)) : []),
    );
  }

  // ---- one transaction, and what became of it
  /** Of all tabs: another one may have sent something a moment ago. */
  const flown = (): readonly Flight[] => {
    flights.look?.();
    return valueOf(flights.read()) ?? [];
  };
  /** The newest first. Of one number there is only the last one, because only one of them can go in. */
  const flying = (from: string, chainId: number): readonly Flight[] =>
    flown().filter((one) => same(one.from, from) && one.chainId === chainId);
  const isAt = (one: Flight, { from, chainId, nonce }: Pick<Flight, 'from' | 'chainId' | 'nonce'>): boolean =>
    same(one.from, from) && one.chainId === chainId && one.nonce === nonce;
  const fly = (next: Flight): void => flights.set([next, ...flown().filter((one) => !isAt(one, next))].slice(0, 16));
  /** It didn't go after all, so whatever had that number before counts again. */
  const flyBack = (one: Flight, before: Flight | undefined): void => {
    const rest = flown().filter((x) => !isAt(x, one));
    flights.set(before ? [before, ...rest] : rest);
  };
  /** Its number is over, and so is every one below it. What was sent behind it can still go in. */
  const land = ({ from, chainId, nonce }: Pick<Flight, 'from' | 'chainId' | 'nonce'>): void =>
    flights.set(flown().filter((one) => !same(one.from, from) || one.chainId !== chainId || one.nonce > nonce));

  type Came = 'done' | 'failed' | 'lost';
  async function landing(
    chainId: number,
    hash: string,
    resend: (() => Promise<ApiResult<unknown>>) | null,
    gone: () => boolean,
  ): Promise<Came> {
    let again = resend;
    for (let n = 1; n <= LOOKS; n += 1) {
      const now = await api().landed(chainId, hash);
      if (now.ok && (now.data.state === 'done' || now.data.state === 'failed')) return now.data.state;
      if (gone()) return 'lost';
      if (again && now.ok && now.data.state === 'unseen' && n % AGAIN_EVERY === 0) {
        const said = await again();
        // Frozen since, or stopped: it never goes in again by itself, also when they open everything a moment later.
        if (!said.ok && NO_MORE.has(said.code ?? '')) again = null;
      }
      await wait(STEP_MS);
    }
    return 'lost';
  }
  interface Coming {
    readonly from: string;
    readonly chainId: number;
    readonly data: string;
    readonly nonce: number;
    /** So many numbers before this one can belong to something that is still on its way. */
    readonly ahead: number;
    /** While somebody takes the money, a stop waits for nothing: it takes the place of whatever is next in line. */
    readonly urgent: boolean;
    /** What to say while something else is in the way. */
    readonly still?: Refused;
  }
  const isUrgent = ({ order }: Pick<Sealed, 'order'>): boolean => order.do === 'stop' || order.do === 'stop all' || order.do === 'alive';
  /** One thing at a time for one wallet or key. Only a stop waits for nobody: it goes ahead of what another tab is at. */
  const inTurn = async <T>(from: string, urgent: boolean, work: () => Promise<T>): Promise<{ done: T } | null> =>
    urgent ? { done: await work() } : deps.alone(from, work);
  /**
   * `over`: it can't go in any more. `maybe`: nobody can say, and `unseen`: the network doesn't show it. What our service hands in for the main key it is asked
   * for itself, and out of the everyday wallet the one place answers. Null: nobody could be asked.
   */
  async function stateOf(one: Flight): Promise<'done' | 'over' | 'waiting' | 'maybe' | 'unseen' | null> {
    const { chainId, from, to, value, data, nonce, hash, takes } = one;
    if (to !== undefined && value !== undefined) {
      const there = takes && { there: () => isPaid(takes, one) },
        fate = await deps.became({ chainId, to, value, data }, from, { nonce, hash, ...there });
      if (fate.is === 'waits') return fate.again || fate.hash === null ? 'maybe' : 'waiting';
      return fate.is === 'done' || fate.is === 'unseen' ? fate.is : 'over';
    }
    if (hash === null) return 'unseen';
    const now = await api().landed(chainId, hash);
    return now.ok ? (now.data.state === 'failed' ? 'over' : now.data.state) : null;
  }
  /**
   * Every payment like this one that ever went through, as the contract wrote it down. Null: nobody could say. Our service has to have read all of the
   * account, which can take more than one answer, and as far as this wallet's own network is now. Otherwise what it doesn't show may only be missing.
   */
  async function allLike(takes: Takes, { chainId, from }: Pick<Flight, 'chainId' | 'from'>): Promise<readonly string[] | null> {
    const node = await deps.reach(from, chainId),
      top = node && (await node('eth_blockNumber', []).catch(() => null));
    if (typeof top !== 'string' || !/^0x[0-9a-f]+$/i.test(top)) return null;
    for (let n = 0; n < 5; n += 1) {
      const now = await api().paid({ chainId, ...takes });
      if (now.ok && now.data.whole && now.data.block >= Number(top)) return now.data.txs;
      await wait(STEP_MS);
    }
    return null;
  }
  async function isPaid({ had, ...takes }: NonNullable<Flight['takes']>, of: Pick<Flight, 'chainId' | 'from'>): Promise<boolean | null> {
    const now = await allLike(takes, of);
    return now && now.some((tx) => !had.includes(tx));
  }
  /** What stands in the way of a new one: an earlier one that nobody has heard of since. Null: nothing. */
  async function before({ from, chainId, data, nonce, ahead, urgent, still = SENDING }: Coming): Promise<ProtectedOutcome | null> {
    if (urgent) return null;
    const all = flying(from, chainId),
      // The same thing under another number that no block has: with this one beside it both could go in.
      one = all.find((x) => x.data === data && x.nonce !== nonce && x.nonce >= nonce - ahead) ?? all[0];
    // This browser doesn't know what is on its way, as after a sign-out. It can be the very same payment.
    if (!one) return ahead > 0 ? refuse(still) : null;
    const state = await stateOf(one);
    if (state === null) return refuse(UNREAD);
    if (state === 'done') {
      land(one);
      refresh();
      return one.data === data ? { result: 'done', words: WENT_IN.already } : null;
    }
    if (state === 'over') {
      land(one);
      return null;
    }
    if (state === 'waiting') return refuse(still);
    if (one.data === data && one.nonce > nonce) return refuse(one.to === undefined ? STILL_OUT : STILL_OUT_OF_WALLET);
    // Its number is still free, so the new one takes that number and only one of the two can ever go in. Beside it nothing else of the wallet may wait.
    if (nonce <= one.nonce) return one.to !== undefined && ahead > 0 ? refuse(still) : null;
    // Its number is used and nothing is on its way, so "wait until it goes through" would say too much.
    if (state === 'maybe') return refuse(one.to !== undefined && ahead === 0 && !deps.made(from) ? NOT_FOUND_OUT : still);
    land(one);
    refresh();
    return refuse(MOVED_ON);
  }
  const LOST: ProtectedOutcome = {
    result: 'unanswered',
    words: 'No response yet. It may have gone through. Check back in a minute before you try again.',
  };
  const REVERTED = no('protected.reverted', 'The network rejected it. Only the network fee was charged.');
  const settled = (one: Pick<Flight, 'from' | 'chainId' | 'nonce'>, came: Came): ProtectedOutcome | null => {
    if (came === 'lost') return LOST;
    land(one);
    refresh();
    return came === 'done' ? null : refuse(REVERTED);
  };

  interface Going extends Pick<Coming, 'chainId' | 'from' | 'urgent'> {
    readonly to: string;
    readonly data: `0x${string}`;
    readonly value: bigint;
    /** What it gives where the wallet holds less than `under`: only what is needed now. */
    readonly else?: { readonly value: bigint; readonly under: bigint };
    readonly of?: Sealed;
  }
  /** Out of the wallet that is open here. `value`: coins of the network that go along. */
  async function byWallet(
    { chainId, from, to, data, value: most, else: less, of, urgent }: Going,
    gone: () => boolean,
  ): Promise<ProtectedOutcome | null> {
    const node = await deps.reach(from, chainId);
    if (!node) return refuse(UNREAD);
    const stray = await straysNow(from);
    // A stop never waits for an answer that didn't come. Only a wallet that is surely elsewhere is held back then.
    if (stray && !(urgent && stray === UNREAD)) return refuse(stray);
    const ahead = urgent && deps.paysAhead(from);
    const nonce = await deps.next(from, chainId, ahead ? { urgent: true } : {});
    // A stop asks nobody what waits.
    const waits = nonce === null || urgent ? false : await deps.waits(from, chainId, nonce);
    if (nonce === null || waits === null) return refuse(UNREAD);
    const stop = await before({
      from,
      chainId,
      data,
      nonce,
      ahead: waits ? Math.max(1, nonce) : 0,
      urgent,
      still: stillSends(deps.made(from)),
    });
    if (stop) return stop;
    const holds = await balanceOf(node, from),
      value = less && holds !== null && holds < less.under ? less.value : most;
    if (holds !== null && holds <= value) return refuse(noGas(chainId, from, holds, value));
    // Known before it goes, so that it can be told apart from the same payment of another day, should its answer get lost.
    // Where nobody can say that, its number alone has to tell later on.
    const had = of?.takes ? await allLike(of.takes, { chainId, from }) : null;
    if (gone()) return refuse(OTHER);
    const takes = of?.takes && had ? { takes: { ...of.takes, had } } : {},
      flight: Flight = { from, chainId, nonce, hash: null, data, to, value: `0x${value.toString(16)}`, ...takes },
      earlier = flying(from, chainId).find((one) => one.nonce === nonce);
    fly(flight);
    const paid = await deps
      .pay({ to, data, value: `0x${value.toString(16)}`, chainId }, from, nonce, ahead ? { urgent: true } : {})
      .catch(() => ({ is: 'lost' }) as const);
    if (paid.is === 'lost') return LOST;
    if (paid.is === 'no') {
      flyBack(flight, earlier);
      const why = no(paid.refused, paid.words);
      return refuse(of ? toldTo(of.order, why) : why);
    }
    fly({ ...flight, hash: paid.hash });
    if (of) {
      goesOut(of, paid.hash);
      of.out.done(true);
    }
    return settled(flight, await landing(chainId, paid.hash, null, gone));
  }
  /** Null: the network didn't say, and then nobody is told that it is too little. */
  const balanceOf = async (node: Node, of: string): Promise<bigint | null> => {
    const said = await node('eth_getBalance', [of, 'latest']).catch(() => null);
    return typeof said === 'string' && /^0x[0-9a-f]+$/i.test(said) ? BigInt(said) : null;
  };
  const noGas = (chainId: number, from: string, holds: bigint, needs: bigint): Refused => {
    const gas = nativeCurrency(chainId)?.symbol ?? 'coin';
    return no(
      'protected.no_fee',
      `Your everyday wallet has ${ofUnits(holds, 18)} ${gas} on ${networkLabel(chainId).name}, and the network’s fee takes ${needs > 0n ? `up to ${round(ofUnits(needs, 18), 4, 'ceil')}` : 'some'} of it. Send ${gas} to ${from} there first. Nothing was sent.`,
    );
  };
  type Good = Extract<ProtectedAccountCheck, { is: 'good' }>;
  const gives = (): boolean => wallet.read() !== null && sendsHere((one) => one.read());
  /** What the main key gets for the fee. With too little it needs that first. With enough for this one it is filled up after it, and never waited for. */
  const giftOf = ({ has: now, costs }: Good): { readonly much: bigint; readonly first: boolean } => {
    const [got, one] = [BigInt(now), BigInt(costs)],
      first = got < one,
      // This one is paid out of it too. Filled up only to what is to be left, it would be short again the moment it signed.
      full = one * (SPARE + 1n);
    return { much: first || (got < full && gives()) ? full - got : 0n, first };
  };
  /** Worked out here. What our service says it costs isn't what is signed. */
  const feeOf = ({ gas, maxFeePerGas }: Good): bigint => BigInt(gas) * BigInt(maxFeePerGas);
  /**
   * What the review said is the most. Up to a seventh more is asked for by a network that got busier: it takes what was said too, because what it asks
   * for has a fifth to spare. Beyond that somebody looks at it once more.
   */
  function within(
    now: Good,
    { fee, gift }: Sealed['most'],
    urgent: boolean,
  ): { readonly good: Good; readonly much: bigint; readonly first: boolean } | null {
    const gas = BigInt(now.gas),
      costs = feeOf(now);
    // With less than it takes, a stop doesn't get into the place of what hangs. Its review said more than it took then.
    if (gas === 0n || (urgent ? costs > fee : costs * 7n > fee * 8n)) return null;
    const each = costs > fee ? fee / gas : BigInt(now.maxFeePerGas),
      tip = BigInt(now.maxPriorityFeePerGas),
      good = { ...now, maxFeePerGas: String(each), maxPriorityFeePerGas: String(tip < each ? tip : each), costs: String(gas * each) },
      { much: wants, first } = giftOf(good),
      much = wants < gift ? wants : gift;
    return first && BigInt(now.has) + much < gas * each ? null : { good, much, first };
  }
  /** As it is this second: a review can be minutes old, and another tab or device can have sent something since. */
  async function asNow(s: Sealed): Promise<Good | ProtectedOutcome> {
    const { at, from, data, order, nonce } = s;
    const now = await api().check({ chainId: at.chainId, from, data });
    // A stop goes with what was read for its review. Whatever has changed since, the contract knows it.
    if (!now.ok) return isUrgent(s) ? s.good : refuse(toldTo(order, refusalOf(now)));
    if (now.data.is === 'refused') return refuse(whyNot(order, now.data, (units) => leftOf(order, units), accountIn(order)));
    // What went out since then can have been this very thing, out of another tab. Only a stop never waits for a second look.
    return !isUrgent(s) && now.data.nonce > nonce ? refuse(MOVED_ON) : now.data;
  }
  /** With the main key: it signs first, and only then does anything leave the wallet that pays its fee. */
  async function byKey(
    key: MainKeyHere,
    s: Sealed,
    now: Good,
    step: (words: string) => void,
    gone: () => boolean,
  ): Promise<ProtectedOutcome | null> {
    const { chainId, keeper } = s.at,
      urgent = isUrgent(s),
      said = within(now, s.most, urgent);
    if (!said) return refuse(DEARER);
    const { good, much, first } = said;
    // Before anybody is asked for their face.
    if (first && !gives()) return refuse(wallet.read() === null ? NO_WALLET : cantSend());
    const next = (now: Good): Coming => ({ from: s.from, chainId, data: s.data, nonce: now.nonce, ahead: now.ahead, urgent });
    const stop = await before(next(good));
    if (stop) return stop;
    const { signCall, showKey, addressOfKey } = await chain();
    step('Confirm with your face, fingerprint or passcode.');
    let shows: KeyShown | null = null;
    const out = await withMainKey(key, addressOfKey, async (main) => {
      if (!shownHere((one) => one.read())) shows = await showKey(main, { chainId, keeper, person: s.user });
      return signCall(main, { chainId, keeper, data: s.data, ...good });
    });
    if (!out.ok) return refuse(KEY_WORDS[out.failure]);
    if (gone()) return refuse(OTHER);
    if (shows) deps.shown.set({ ...(shows as KeyShown), chainId, keeper });
    // Once it is theirs neither the old key nor the wallet for every day is named any more, and somebody nobody knows would hear nothing.
    if (s.order.do === 'accept') await warnMe(s.order.account);
    // What a stop needs first takes the place of whatever hangs in that wallet. What only fills the key up for the next time waits its turn.
    const give = (from: string, urgent: boolean) =>
      inTurn(from, urgent, () =>
        byWallet(
          {
            chainId,
            from,
            to: s.from,
            data: '0x',
            value: much,
            urgent,
            // A wallet with too little to fill the key up still gives what this one needs, and keeps the rest for its own fees.
            ...(first ? { else: { value: feeOf(good) - BigInt(good.has), under: much + GIVING_GAS * BigInt(good.maxFeePerGas) } } : {}),
          },
          gone,
        ),
      );
    if (first) {
      const from = wallet.read();
      if (from === null) return refuse(NO_WALLET);
      step('Your everyday wallet sends the main key the network fee.');
      const gave = await give(from, urgent);
      if (!gave) return refuse(BUSY);
      if (gave.done && gave.done.result !== 'done') return gave.done;
    }
    const { signed, hash } = out.data,
      flight: Flight = { from: s.from, chainId, nonce: good.nonce, hash, data: s.data },
      // Without an answer nobody knows whether the network has it, also where it may well have.
      handIn = async () => {
        const said = await api().send(chainId, signed);
        if (said.ok) s.out.done(true);
        return said;
      };
    // One tab at a time, and only for this moment.
    const turn = await inTurn(s.from, urgent, async (): Promise<ProtectedOutcome | null> => {
      const now = await asNow(s);
      if ('result' in now) return now;
      const other = await before(next(now));
      if (other) return other;
      // Something else has this number by now, so this signature is worth nothing any more.
      if (now.nonce > good.nonce) return refuse(MOVED_ON);
      if (gone()) return refuse(OTHER);
      step('Sent to the network.');
      const had = flying(s.from, chainId).find((one) => one.nonce === good.nonce);
      fly(flight);
      const sent = await handIn();
      if (!sent.ok && NOT_TAKEN.has(sent.code ?? '')) {
        // This one never left. The same thing may be on its way from a press before it, and then that one counts again.
        flyBack(flight, had);
        return refuse(toldTo(s.order, refusalOf(sent)));
      }
      goesOut(s, hash);
      return null;
    });
    if (!turn) return refuse(BUSY);
    if (turn.done) return turn.done;
    const became = settled(flight, await landing(chainId, hash, handIn, gone)),
      from = wallet.read();
    // What was asked for is done. A wallet that is empty or says no changes nothing about it.
    if (became === null && much > 0n && !first && from !== null && gives() && !gone()) {
      step('Confirmed. Your everyday wallet now tops up the main key’s network fee.');
      await give(from, false).catch(() => null);
    }
    return became;
  }

  // ---- what an order is, as a call to the contract
  interface Told {
    readonly call: KeeperCall;
    readonly by: 'main key' | 'everyday wallet';
    readonly waits: number | null;
  }
  async function tell(order: ProtectedOrder, at: Ready, key: MainKeyHere | null): Promise<Told | Refused> {
    const open = wallet.read(),
      get: Get = (one) => one.read(),
      urgent = isUrgent({ order }),
      now = await fresh(urgent);
    if ('refused' in now) return urgent && order.do !== 'protect' ? blind(order, at, key) : now;
    if (order.do === 'draw') {
      const of = oneOf(now.every, order.account);
      if (!of || open === null) return NO_WALLET;
      if (!of.account.allowances?.some(({ who, asset }) => asset === order.asset && same(who.address, open))) return NO_ALLOWANCE;
      const to = readAddress(order.to);
      if ('refused' in to) return to;
      return paid('pay', order, of.view, of.account.address, { by: 'everyday wallet', waits: null }, reads(get, at.chainId));
    }
    // A friend's account isn't theirs before they have it: asking for it and taking it look it up among all they know.
    const mineOf = order.do === 'protect' ? null : (oneOf(now.mine, order.account) ?? oneOf(now.looked, order.account)),
      account = mineOf?.account ?? null,
      wrong = problemOf(order, account, { key: key?.address ?? null, wallet: open, silence: at.waits.silence });
    if (wrong) return wrong;
    if (order.do === 'protect') {
      if (!key) return NOT_HERE;
      const start = startOf(order, at.chainId);
      return 'refused' in start ? start : { call: { do: 'make', start, number: 0n }, by: 'main key', waits: null };
    }
    if (order.do === 'inherit') {
      const of = oneOf(now.every, order.account);
      if (!of || open === null) return NO_WALLET;
      return { call: { do: 'inherit', safe: of.account.address }, by: 'everyday wallet', waits: at.waits.notice };
    }
    if (order.do === 'agree') {
      const of = oneOf(now.every, order.account),
        one = of?.view.waiting.find(({ id }) => id === order.id);
      if (!of || open === null) return NO_WALLET;
      if (!of.account.guardians.some(({ address }) => same(address, open))) return NO_FRIEND;
      if (same(of.account.heir?.who.address ?? null, open)) return HEIR_AGREES_NOT;
      if (!one) return no('protected.over', 'This request is no longer pending.');
      // What they read has to be what they agree to, byte for byte.
      const asked = callOf(one.asked, of.account.address),
        call = asked ? (await chain()).callData(asked) : null;
      if (!call || !same(call, one.call)) return UNLIKE;
      const safe = of.account.address,
        deadline = of.view.now + AGREES_FOR_S;
      return { call: { do: 'agree', safe, id: one.id, call, guardian: open, deadline }, by: 'everyday wallet', waits: null };
    }
    if (order.do === 'take' && order.as === 'heir') {
      const of = oneOf(now.every, order.account),
        start = startOf(order, at.chainId);
      if (!of || open === null) return NO_WALLET;
      return 'refused' in start ? start : { call: { do: 'take', safe: of.account.address, start }, by: 'everyday wallet', waits: null };
    }
    if (!mineOf || !account) return no('protected.none', 'There is no protected account here.');
    const safe = account.address,
      /** The main key gives its orders from this device, or the wallet that is open here owns the account itself. */
      by = account.key === 'wallet' ? ('everyday wallet' as const) : ('main key' as const);
    if (order.do === 'bring back') {
      const request = requestFor(safe);
      // Signed for the key it has already, it is a stop, which is another order.
      if (!request || !key || account.key === 'main') return NOT_HERE;
      if (isClaimed(account) && !request.overrules) return CLAIMED;
      const got = await api().vouched(input(request));
      if (!got.ok) return refusalOf(got);
      const { signatures, threshold } = got.data;
      if (threshold === 0 || signatures.length < threshold) return no('protected.too_few', 'Not enough friends have signed yet.');
      return {
        call: { do: 'recover', safe, newOwner: request.newKey, overrules: request.overrules, deadline: request.until, signatures },
        by: 'main key',
        waits: request.overrules ? at.waits.overrule : at.waits.recovery,
      };
    }
    if (order.do === 'take') {
      const start = startOf(order, at.chainId);
      if (account.key !== 'next' || account.next?.by !== 'guardians') return NOT_HERE;
      return 'refused' in start ? start : { call: { do: 'take', safe, start }, by, waits: null };
    }
    if (order.do === 'accept')
      // Also when the wallet that is open here owned it so far, as an heir's does: it is the new main key that says yes.
      return account.next?.by === 'main key' && same(account.next.key, key?.address ?? null)
        ? { call: { do: 'accept', safe }, by: 'main key', waits: null }
        : NOT_HERE;
    /*
     * While an account names an everyday wallet, that one alone pays at once. The main key could too, but each of the two counts its own transactions:
     * a payment without an answer from the one, pressed again with the other, would go out twice (seed 2900200).
     */
    if (order.do === 'pay' && !order.slowly && account.everyday !== null && !account.everydayHere)
      return account.key === 'main' || account.key === 'wallet' ? NOT_EVERYDAY : NOT_HERE;
    if (order.do === 'pay' && !order.slowly && account.everyday !== null && !paysDaily(account, order.asset)) return EVERYDAY_OVER;
    if (order.do === 'pay' && !order.slowly && account.everydayHere)
      return paid('pay', order, mineOf.view, safe, { by: 'everyday wallet', waits: null }, reads(get, at.chainId));
    // A stolen everyday wallet is ended from the phone that has it too, so the main key needn't be at hand.
    if (order.do === 'stop all' && (order.by === 'everyday wallet' || (account.key !== 'main' && account.key !== 'wallet')))
      return account.everydayHere ? { call: { do: 'stop all', safe }, by: 'everyday wallet', waits: null } : NOT_HERE;
    // Somebody who lives on the everyday wallet needs no main key to say that they are there.
    if (order.do === 'alive' && account.key !== 'main' && account.key !== 'wallet' && account.everydayHere && !everydayShows(account))
      return no('protected.main_key_only', `${ONLY_MAIN_SHOWS} Use your main key.`);
    if (order.do === 'alive' && account.key !== 'main' && account.key !== 'wallet')
      return account.everydayHere ? { call: { do: 'alive', safe }, by: 'everyday wallet', waits: null } : NOT_HERE;
    if (account.key !== 'main' && account.key !== 'wallet') return NOT_HERE;
    if (order.do === 'stop all') return { call: { do: 'stop all', safe }, by, waits: null };
    if (order.do === 'alive') return { call: { do: 'alive', safe }, by, waits: null };
    if (order.do === 'stop') {
      if (!account.next?.overrules) return { call: { do: 'stop', safe, deadline: 0, signatures: [] }, by, waits: null };
      const request = requestFor(safe);
      if (!request || !same(request.newKey, mineOf.view.state?.owner ?? null)) return overruled(account.stand);
      const got = await api().vouched(input(request));
      if (!got.ok) return refusalOf(got);
      const { signatures, threshold } = got.data;
      if (threshold === 0 || signatures.length < threshold) return overruled(account.stand);
      return { call: { do: 'stop', safe, deadline: request.until, signatures }, by, waits: null };
    }
    if (account.restsUntil !== null) return resting(account);
    if (order.do === 'everyday') {
      if (order.wallet === null || !order.ends) return { call: { do: 'daily', safe, daily: order.wallet }, by, waits: null };
      const token = tokenOf(order.ends.asset, mineOf.view, reads(get, at.chainId));
      if (!token) return no('protected.amount', `${order.ends.asset} isn’t known here.`);
      // The day's limit of the account holds it. Its own terms only say until when.
      const terms = { token: token.at, perDay: ALL, total: ALL, until: Math.floor(order.ends.until / 1000), payees: [] };
      return { call: { do: 'daily with', safe, daily: order.wallet, terms }, by, waits: null };
    }
    if (order.do === 'allow' || order.do === 'end allowance') {
      const token = tokenOf(order.asset, mineOf.view, reads(get, at.chainId)),
        call = (terms: Omit<Terms, 'token'>): Told | Refused =>
          token
            ? { call: { do: 'allow', safe, who: order.who.address, terms: { token: token.at, ...terms } }, by, waits: null }
            : no('protected.amount', `${order.asset} isn’t known here.`);
      if (order.do === 'end allowance') return call({ perDay: 0n, total: 0n, until: 0, payees: [] });
      const [perDay, total] = token ? [unitsOf(order.aDay, token.decimals), unitsOf(order.total, token.decimals)] : [null, null];
      if (!perDay || !total) return no('protected.amount', `This isn’t an amount of ${order.asset}.`);
      return call({ perDay, total, until: Math.floor(order.until / 1000), payees: order.only.map((one) => one.address) });
    }
    if (order.do === 'pay') {
      const slow = order.slowly === true;
      return paid(
        slow ? 'pay slowly' : 'pay',
        order,
        mineOf.view,
        safe,
        { by, waits: slow ? at.waits.slow : null },
        reads(get, at.chainId),
      );
    }
    const slow = at.waits.slow;
    switch (order.do) {
      case 'limit':
      case 'cap': {
        const coin = account.coins.find((one) => one.asset === order.asset),
          token = tokenOf(order.asset, mineOf.view, reads(get, at.chainId)),
          perDay = token && unitsOf(order.aDay, token.decimals);
        if (!coin || !token || perDay === null) return no('protected.amount', `This isn’t an amount of ${order.asset}.`);
        if (order.do === 'cap') {
          const cap = coin.caps.find((one) => same(one.payee.address, order.payee.address))?.aDay ?? coin.perPayee,
            raises = perDay > (unitsOf(cap, token.decimals) ?? 0n);
          return { call: { do: 'cap', safe, token: token.at, payee: order.payee.address, perDay }, by, waits: raises ? slow : null };
        }
        const perPayee = unitsOf(order.perPayee, token.decimals);
        if (perPayee === null) return no('protected.amount', `This isn’t an amount of ${order.asset}.`);
        const raises = perDay > (unitsOf(coin.aDay, token.decimals) ?? 0n) || perPayee > (unitsOf(coin.perPayee, token.decimals) ?? 0n);
        return { call: { do: 'limit', safe, token: token.at, perDay, perPayee }, by, waits: raises ? slow : null };
      }
      case 'guardians': {
        const guardians = order.guardians.map((one) => one.address);
        return { call: { do: 'guardians', safe, guardians, ...need(order) }, by, waits: slow };
      }
      case 'heir': {
        const heir = order.heir?.address ?? null;
        return { call: { do: 'heir', safe, heir, silence: heir ? order.silence : 0 }, by, waits: slow };
      }
      case 'move key':
        return { call: { do: 'owner', safe, owner: order.to }, by, waits: slow };
      case 'leave':
        return { call: { do: 'leave', safe, to: order.to }, by, waits: slow };
      default:
        return no('protected.unknown', 'This can’t be done here.');
    }
  }
  /** Guardians named a key that isn't theirs. Only more of them can overrule that. */
  const isClaimed = ({ next }: Account): boolean => next?.by === 'guardians' && !next.yours;
  /** Without guardians nobody is needed, and nobody overrules anybody. */
  const need = (of: Pick<Settings, 'guardians' | 'need' | 'overrule'>): { threshold: number; overrule: number } =>
    of.guardians.length > 0 ? { threshold: of.need, overrule: of.overrule } : { threshold: 0, overrule: 0 };
  function startOf(order: Settings, chainId: number): Start | Refused {
    const limits: { token: string; perDay: bigint; perPayee: bigint }[] = [];
    for (const one of order.limits) {
      const [token, second] = known((x) => x.read(), chainId).filter((x) => x.coin === one.asset),
        [perDay, perPayee] = token ? [unitsOf(one.aDay, token.decimals), unitsOf(one.perPayee, token.decimals)] : [null, null];
      if (!token || second || perDay === null || perPayee === null) return no('protected.amount', `This isn’t an amount of ${one.asset}.`);
      limits.push({ token: token.token ?? NATIVE, perDay, perPayee });
    }
    return {
      daily: order.everyday,
      guardians: order.guardians.map((one) => one.address),
      ...need(order),
      heir: order.heir?.address ?? null,
      silence: order.heir ? order.silence : 0,
      limits,
    };
  }
  const tokenOf = (asset: string, view: ProtectedAccountView, of: Reads): { at: string; decimals: number } | null => {
    for (const [at, one] of coinsBy(view, of)) {
      if (one.decimals !== null ? one.asset === asset : smallest(one.asset) === asset) return { at, decimals: one.decimals ?? 0 };
    }
    return null;
  };
  function paid(
    how: 'pay' | 'pay slowly',
    order: Extract<ProtectedOrder, { do: 'pay' | 'draw' }>,
    view: ProtectedAccountView,
    safe: string,
    rest: Pick<Told, 'by' | 'waits'>,
    of: Reads,
  ): Told | Refused {
    const token = tokenOf(order.asset, view, of),
      amount = token && unitsOf(order.amount, token.decimals);
    if (!token || amount === null || amount === 0n) return no('protected.amount', `This isn’t an amount of ${order.asset}.`);
    return { call: { do: how, safe, token: token.at, to: order.to, amount }, ...rest };
  }
  /** The account can't be read right now, and a stop waits for that no more than for anything else. The contract itself says whose it is. */
  async function blind(order: ProtectedOrder & { account: string }, at: Ready, key: MainKeyHere | null): Promise<Told | Refused> {
    const safe = order.account,
      call: KeeperCall =
        order.do === 'alive' || order.do === 'stop all' ? { do: order.do, safe } : { do: 'stop', safe, deadline: 0, signatures: [] },
      open = wallet.read();
    if (!key) return open === null ? UNREAD : { call, by: 'everyday wallet', waits: null };
    const data = (await chain()).callData(call),
      said = open === null ? null : await api().check({ chainId: at.chainId, from: key.address, data }),
      isAnother = said?.ok && said.data.is === 'refused' && said.data.why === 'not yours';
    return { call, by: isAnother ? 'everyday wallet' : 'main key', waits: null };
  }
  /** As it is now, or that nobody can say. Only a stop is made out of an answer that is late. */
  async function fresh(late = false): Promise<{ mine: readonly Seen[]; looked: readonly Seen[]; every: readonly Seen[] } | Refused> {
    const stop = mine.watch(() => undefined);
    try {
      for (let n = 0; n < 20; n += 1) {
        const [own, other, list] = [mine.read(), looked.read(), every.read()];
        if (has(own) && has(other) && has(list) && (late || !own.late)) return { mine: own.value, looked: other.value, every: list.value };
        if (!has(own) && own.missing === 'unread') return UNREAD;
        await wait(250);
      }
      return UNREAD;
    } finally {
      stop();
    }
  }

  /**
   * What would be a way in without a way out: a new account, one that an heir owns with that very wallet, and a wallet that is named for every day. The one
   * that is open here and owns the account names another one, which it can't be itself. The way back into an account that stands is none of it: money is in
   * there and somebody else may be after it, so it goes on with what the main key has for the fee.
   */
  const begins = (order: ProtectedOrder): boolean => {
    switch (order.do) {
      case 'protect':
      case 'inherit':
        return true;
      case 'take':
        return order.as === 'heir' || order.everyday !== null;
      case 'everyday':
        return order.wallet !== null && accountIn(order)?.key !== 'wallet';
      default:
        return false;
    }
  };

  async function review(order: ProtectedOrder): Promise<ProtectedReviewed | Refused> {
    const user = userId.read(),
      at = place.read();
    if (user === null) return OTHER;
    if (!has(at) || !at.value) return UNREAD;
    const later = heldUp(order) ?? (begins(order) ? await straysNow(wallet.read()) : null);
    if (later) return later;
    const ready = at.value,
      get: Get = (one) => one.read(),
      key = here(get);
    let told: Told | Refused;
    let data: `0x${string}`;
    if (order.do === 'finish') {
      // The same call a second time, byte for byte as it was asked for.
      const now = await fresh();
      if ('refused' in now) return now;
      const of = oneOf(now.mine, order.account),
        one = of?.view.waiting.find((x) => x.id === order.id),
        by = of?.account.key === 'wallet' ? ('everyday wallet' as const) : ('main key' as const);
      if (!of || !one) return no('protected.over', 'This request is no longer pending.');
      if (of.account.key !== 'main' && of.account.key !== 'wallet') return NOT_HERE;
      // Made here out of what the page says it is. It is the same only if that is what was asked for.
      const call = callOf(one.asked, of.account.address);
      data = call ? (await chain()).callData(call) : '0x';
      if (!call || !same(data, one.call)) return UNLIKE;
      told = { call, by, waits: null };
    } else {
      told = await tell(order, ready, key);
      if ('refused' in told) return told;
      data = (await chain()).callData(told.call);
    }
    const from = told.by === 'main key' ? (key?.address ?? null) : wallet.read();
    if (from === null) return told.by === 'main key' ? NOT_HERE : NO_WALLET;
    if (told.by === 'everyday wallet' && !sendsHere(get)) return cantSend();
    if (order.do === 'protect') {
      // Somebody who made one already gets that one, and never a second one beside it.
      const has_ = await api().held(ready.chainId, from);
      if (!has_.ok) return refusalOf(has_);
      if (has_.data.accounts[0]) {
        await warnMe(has_.data.accounts[0]);
        refresh();
        return no('protected.there', 'You already have a protected account.');
      }
    }
    let now = await api().check({ chainId: ready.chainId, from, data });
    if (told.call.do === 'make' && now.ok && now.data.is === 'refused' && now.data.why === 'unknown') {
      // Somebody else made the Safe at the address of the first number. It holds nothing of this person's, and any other number does it.
      data = (await chain()).callData({ ...told.call, number: crypto.getRandomValues(new BigUint64Array(1))[0] ?? 1n });
      now = await api().check({ chainId: ready.chainId, from, data });
    }
    // Our service says nothing about an account to somebody it doesn't know to have that wallet. So a wallet that they brought says once whose it is.
    const unknown = order.do === 'draw' && now.ok && now.data.is === 'refused' && now.data.why === 'wallet unread' && !deps.made(from);
    if (unknown && (await showWallet(user, ready, order.account, from))?.ok)
      now = await api().check({ chainId: ready.chainId, from, data });
    if (userId.read() !== user) return OTHER;
    if (!now.ok) return toldTo(order, refusalOf(now));
    if (now.data.is === 'refused') return whyNot(order, now.data, (units) => leftOf(order, units), accountIn(order));
    const gas = nativeCurrency(ready.chainId)?.symbol ?? 'coin',
      // A stop that has to take the place of another one needs more than it took when it was looked at: twice as much where the network said "too little".
      costs = feeOf(now.data),
      fee = isUrgent({ order }) ? (costs * 5n) / 2n : costs,
      { much, first } = told.by === 'main key' ? giftOf({ ...now.data, costs: String(costs) }) : { much: 0n, first: false },
      stray = much > 0n && gives() ? await straysNow(wallet.read()) : null,
      /** Surely elsewhere. One whose node only didn't answer never keeps somebody from a stop. */
      away = stray === UNREAD ? null : stray,
      gift = away && !first ? 0n : much,
      reviewed = Object.assign({} as ProtectedReviewed, {
        order,
        signs: told.by,
        fee: { asset: gas, amount: ofUnits(fee, 18) },
        gift: gift > 0n ? { asset: gas, amount: ofUnits(gift, 18), first } : null,
        means:
          order.do === 'protect' || order.do === 'take'
            ? meaning(order, ready.waits)
            : // also when what waited is finished: that is when it begins to hold
              told.call.do === 'guardians'
              ? meaning({ ...told.call, need: told.call.threshold }, ready.waits)
              : null,
        waits: waitedAlready(order, data) ? null : told.waits,
        ...(isUrgent({ order }) && now.data.ahead > 0 && (told.by === 'main key' || deps.paysAhead(from))
          ? { instead: true as const }
          : {}),
        ...(told.by === 'everyday wallet' &&
        !deps.made(from) &&
        flying(from, ready.chainId).some((one) => one.hash === null && one.data === data)
          ? { open: true as const }
          : {}),
        until: Date.now() + REVIEW_MS,
      } satisfies Omit<ProtectedReviewed, symbol>);
    if (gift > 0n && (away || !gives())) {
      const closed = wallet.read() === null;
      return no(
        'protected.no_fee',
        `The main key has no funds for the network fee. ${
          // Nothing that somebody sends from outside arrives on a network of ours, so there no address is given.
          ready.fills !== undefined
            ? closed
              ? 'Open your INTAFACED wallet here to cover it.'
              : (away ?? cantSend()).words
            : `${closed ? 'Open your everyday wallet here, or send' : `Your wallet can’t send ${away ? 'it from the network it is on' : 'yet'}. Send`} ${round(ofUnits(gift, 18), 4, 'ceil')} ${gas} to ${from} on ${networkLabel(ready.chainId).name}.`
        }`,
      );
    }
    sealed.set(reviewed, {
      order,
      user,
      at: ready,
      from,
      data,
      nonce: now.data.nonce,
      good: now.data,
      most: { fee, gift },
      pays: paysOf(order),
      takes:
        order.do === 'draw' && told.call.do === 'pay' && !deps.made(from)
          ? { account: told.call.safe, by: from, token: told.call.token, to: told.call.to, amount: String(told.call.amount) }
          : null,
      going: null,
      tx: null,
      out: signal(),
    });
    return reviewed;
  }
  /** What an order takes out at once for the everyday wallet of whoever is signed in. */
  function paysOf(order: ProtectedOrder): Sealed['pays'] {
    const own = mine.read();
    if (!has(own) || (order.do !== 'finish' && (order.do !== 'pay' || order.slowly))) return null;
    const waits = order.do === 'finish' && oneOf(own.value, order.account)?.account.waiting.find((one) => one.id === order.id)?.deed,
      pay = order.do === 'pay' ? order : waits && waits.what === 'pay' ? { ...waits, to: waits.to.address } : null;
    return pay && same(pay.to, deps.everyday.read()) ? { account: order.account, asset: pay.asset, amount: pay.amount } : null;
  }
  /** Exactly this was asked for before and its wait is over, so it is done at once. */
  const waitedAlready = (order: ProtectedOrder, data: string): boolean => {
    const own = mine.read(),
      seen = order.do === 'protect' || !has(own) ? null : oneOf(own.value, order.account);
    return seen?.view.waiting.some((one) => same(one.call, data) && one.from <= seen.view.now) === true;
  };
  const accountIn = (order: ProtectedOrder): Account | null => {
    const all = every.read();
    return order.do === 'protect' || !has(all) ? null : (oneOf(all.value, order.account)?.account ?? null);
  };
  const leftOf = (order: ProtectedOrder, units: string): string => {
    const own = order.do === 'draw' ? every.read() : mine.read(),
      at = place.read();
    if ((order.do !== 'pay' && order.do !== 'draw') || !has(own) || !has(at) || !at.value) return 'Less';
    const seen = oneOf(own.value, order.account);
    if (!seen) return 'Less';
    const { chainId } = at.value,
      token = tokenOf(
        order.asset,
        seen.view,
        reads((one) => one.read(), chainId),
      );
    return token ? `${ofUnits(BigInt(units), token.decimals)} ${order.asset}` : 'Less';
  };

  const DONE: Readonly<Record<ProtectedOrder['do'], string>> = {
    protect: 'Protected account created.',
    pay: 'Withdrawal sent.',
    limit: 'Limit set.',
    cap: 'Limit for this address set.',
    guardians: 'Friends set.',
    heir: 'Heir set.',
    everyday: 'Everyday wallet changed.',
    allow: 'Allowance set. Send them the link.',
    'end allowance': 'Allowance ended.',
    draw: 'Sent.',
    finish: 'Done.',
    stop: 'Stopped. All pending requests are cancelled.',
    'stop all': 'Stopped on the network. The everyday wallet, all allowances and all pending requests are off.',
    'move key': 'The other key can now take over on its own device.',
    accept: 'This device holds the main key now. Name your everyday wallet again.',
    alive: 'Confirmed. The heir’s waiting period starts again.',
    leave: 'Account handed over.',
    'bring back': 'New main key named.',
    take: 'The account is yours. Only the settings you just made apply.',
    agree: 'You agreed. They can confirm it sooner now.',
    inherit: 'Claim requested. If the owner doesn’t respond, you can take the account after the notice period.',
  };
  /**
   * The same call asks for something and, after the wait, does it. Which of the two it was the network says and not the review, because what waited can
   * have been stopped in between, and what is asked for can have waited already.
   */
  async function askedOnly({ at, tx }: Sealed, account: string): Promise<boolean | null> {
    for (let n = 0; n < 3; n += 1) {
      const now = await api().look({ chainId: at.chainId, account, tokens: [] });
      const did = now.ok ? now.data.changes.filter((one) => same(one.tx, tx)) : [];
      if (did.length > 0) return did.some((one) => one.what === 'asked');
      await wait(STEP_MS);
    }
    return null;
  }
  async function deliver(reviewed: ProtectedReviewed, s: Sealed, step: (words: string) => void): Promise<ProtectedOutcome> {
    const { order } = reviewed,
      { chainId, keeper } = s.at,
      gone = () => userId.read() !== s.user;
    if (gone()) return refuse(OTHER);
    if (Date.now() > reviewed.until) return refuse(LATE);
    const later = heldUp(order);
    if (later) return refuse(later);
    // The page names what waits as it reads now. What is signed is what it was when it was looked at.
    if (order.do === 'finish') {
      const own = mine.read(),
        shown = has(own) ? oneOf(own.value, order.account)?.view.waiting.find(({ id }) => id === order.id) : null,
        call = shown ? callOf(shown.asked, order.account) : null;
      if (!call || !same((await chain()).callData(call), s.data)) return refuse(MOVED_ON);
    }
    let out: ProtectedOutcome | null;
    if (reviewed.signs === 'main key') {
      const key = here((one) => one.read());
      if (!key || !same(key.address, s.from)) return refuse(NOT_HERE);
      const good = await asNow(s);
      out = 'result' in good ? good : await byKey(key, s, good, step, gone);
    } else {
      if (!same(wallet.read(), s.from)) return refuse(NO_WALLET);
      if (!sendsHere((one) => one.read())) return refuse(cantSend());
      step('The wallet open here signs this.');
      const turn = await inTurn(s.from, isUrgent(s), async () => {
        const good = await asNow(s);
        return 'result' in good
          ? good
          : byWallet({ chainId, from: s.from, to: keeper, data: s.data, value: 0n, of: s, urgent: isUrgent(s) }, gone);
      });
      if (!turn) return refuse(BUSY);
      out = turn.done;
    }
    if (out && out.result !== 'done') return out;
    const warned = await after(order, s);
    refresh();
    // Whoever has just got the account must not read for a moment longer that somebody else is taking it.
    if (order.do === 'take' || order.do === 'accept')
      for (let n = 0; n < 8 && !gone(); n += 1) {
        const own = mine.read();
        if (has(own) && oneOf(own.value, order.account)?.account.next === null) break;
        await wait(STEP_MS);
        refresh();
      }
    if (out) return out;
    const heard = (words: string): ProtectedOutcome => ({
      result: 'done',
      words: warned ? words : `${words} ${UNWARNED} Switch them on in “Protected money”.`,
    });
    if (order.do === 'bring back')
      return heard('New main key named. Withdrawals are blocked. After the waiting period the key can take over the account.');
    if (order.do === 'inherit') return { result: 'done', words: DONE.inherit };
    if (order.do !== 'protect' && TWICE.has(order.do) && (order.do !== 'pay' || order.slowly)) {
      const asked = await askedOnly(s, order.account);
      if (asked !== false) return heard(asked === null ? WENT_IN.unseen : order.do === 'finish' ? WENT_IN.anew : WENT_IN.asked);
    }
    return heard(DONE[order.do]);
  }
  /** Our service has just taken it. Until its list says so too nobody reads that it isn't watched, and from then on the list alone counts. */
  async function untilListed(user: string, account: string, key: string | null): Promise<void> {
    const list = deps.read(followedKey(user), (signal) => api().followed(signal), FOLLOWED_MS);
    for (let n = 0; n < 8; n += 1) {
      const row = list.read().data?.accounts.find((one) => same(one.account, account));
      if (row && (key === null || row.keys.some((one) => same(one, key)))) break;
      await wait(STEP_MS);
    }
    const now = valueOf(newest.read());
    if (now?.user === user && same(now.account, account)) newest.set({ is: 'known', value: null, at: 0 });
  }
  const justTook = (user: string, account: string, key: string | null): void => {
    newest.set({ is: 'known', value: { user, account }, at: 0 });
    void untilListed(user, account, key);
  };
  /** What stays with the person, and that they are warned from the first minute. False: our service doesn't watch the account for them. */
  async function after(order: ProtectedOrder, s: Sealed): Promise<boolean> {
    const gone = () => userId.read() !== s.user;
    if (gone()) return true;
    const people =
      order.do === 'protect' || order.do === 'take'
        ? [...order.guardians, order.heir]
        : order.do === 'guardians'
          ? order.guardians
          : order.do === 'heir'
            ? [order.heir]
            : order.do === 'cap'
              ? [order.payee]
              : order.do === 'allow'
                ? [order.who, ...order.only]
                : [];
    // One that is refused, such as a name they gave somebody else, costs the name and never the order.
    for (const one of people)
      if (one?.name && !gone() && one.name !== names.read().get(low(one.address))) await deps.call(one.address, one.name);
    if (gone()) return true;
    if (order.do === 'take') keepRequest(order.account, null);
    else if (order.do === 'protect') deps.draft.set(null);
    const { chainId } = s.at,
      shown = shownHere((one) => one.read()) ?? undefined;
    if (order.do !== 'protect') {
      return same(shown?.key ?? null, s.from) && order.do !== 'leave' ? (await warnMe(order.account)) || gone() : true;
    }
    for (let n = 0; n < 5 && !gone(); n += 1) {
      const now = await api().held(chainId, s.from),
        account = now.ok ? now.data.accounts[0] : undefined;
      if (account && (await api().follow({ chainId, account, shown })).ok) {
        justTook(s.user, account, shown?.key ?? null);
        return true;
      }
      await wait(STEP_MS);
    }
    return gone();
  }

  /** The key signs at once what shows it to our service, so nobody is asked for their face a second time for that. */
  async function keep(
    work: (addressOf: (key: Uint8Array) => Promise<string>) => Promise<MainKeyResult<MainKeyHere>>,
  ): Promise<MainKey | Refused> {
    const user = userId.read(),
      at = place.read(),
      { addressOfKey, showKey } = await chain();
    if (user === null) return OTHER;
    let shows: Parameters<typeof deps.shown.set>[0] = null;
    const out = await work(async (key) => {
      if (has(at) && at.value) {
        const { chainId, keeper } = at.value;
        shows = { ...(await showKey(key, { chainId, keeper, person: user })), chainId, keeper };
      }
      return addressOfKey(key);
    });
    if (!out.ok) return KEY_WORDS[out.failure];
    if (userId.read() !== user) return OTHER;
    deps.key.set(out.data);
    deps.shown.set(shows);
    refresh();
    return shown(out.data);
  }

  const asked = perKey((text: string) => {
    const [chainId = '0', account = '', newKey = '', kind = '', until = '0'] = text.split(':');
    const request: Request = { chainId: Number(chainId), account, newKey, overrules: kind === 'overrules', until: Number(until) };
    const letters = derive((get) => get(lettersRead));
    const lettersRead = deps.read(
      `next-protected-letters:${text}`,
      async () => {
        const { wordOf } = await chain();
        return { ok: true as const, data: wordOf(input(request)) };
      },
      3_600_000,
    );
    return live(about, (get): Answer<Asked> => {
      const user = get(userId);
      if (user === null) return FIRST;
      const vouched = answer(
        get(deps.read(`next-protected-vouched:${user}:${text}`, (signal) => api().vouched(input(request), signal), LOOK_MS)),
      );
      const called = get(names),
        open = get(wallet);
      return all([vouched, answer(get(letters)), look(get, user, request.chainId, account)] as const, (now, word, view): Asked => {
        const signed = now.signatures.map((one) => one.signer);
        return {
          request,
          for: same(view.state?.owner ?? null, newKey) ? 'stand with' : 'bring back',
          letters: word,
          owner: view.state?.owner ?? null,
          claim: now.claim,
          need: now.threshold,
          signed: signed.map((address) => ({ address, name: called.get(low(address)) ?? null })),
          me:
            open === null
              ? 'no wallet'
              : signed.some((one) => same(one, open))
                ? 'signed'
                : view.state?.guardians.some((one) => same(one, open))
                  ? 'can sign'
                  : 'not one',
          over: isSettled(view.state, request)
            ? 'settled'
            : view.now >= request.until
              ? 'too late'
              : now.claim === null
                ? 'answered'
                : null,
        };
      });
    });
  });
  const textOf = (one: Request): string =>
    [one.chainId, one.account, one.newKey, one.overrules ? 'overrules' : 'claims', one.until].join(':');

  return {
    here: live(about, (get) => map(get(place), (at) => at !== null)),
    shut: live(about, (get) => map(get(places), (all) => whyShut(all, open))),
    offer: live(about, (get): Answer<Offer> => {
      const at = get(place);
      if (!has(at)) return at;
      if (!at.value) return { missing: 'unread', why: 'It isn’t offered here.' };
      const { chainId, waits } = at.value,
        everyday = get(deps.everyday),
        tokens = known(get, chainId),
        assets = tokens.map((one) => one.coin),
        once = (coin: string): boolean => assets.indexOf(coin) === assets.lastIndexOf(coin);
      return {
        ...at,
        value: {
          network: networkLabel(chainId).name,
          chainId,
          waits,
          assets: assets.filter(once),
          // Two coins of one name can't be told apart, so neither is offered.
          dollar: tokens.find((one) => one.dollar && once(one.coin))?.coin ?? null,
          everyday,
          everydayHere: same(everyday, get(wallet)),
          ...(get(wallet) !== null && !sendsHere(get) ? { onlySigns: true as const } : {}),
          ...((later) => (later ? { notYet: later } : {}))(notYet(get)),
          ...(lets(get, 'heir') ? {} : { heirLater: NO_HEIR_YET }),
          device: canHoldMainKey() ? 'can hold it' : 'can’t',
          byName: get(deps.byName),
          ...(at.value.fills === undefined ? {} : { walletFill: at.value.fills }),
        },
      };
    }),
    accounts: live(about, (get) => map(get(mine), (all) => all.map(({ account }) => account))),
    looked: live(about, (get) => map(get(looked), (all) => all.map(({ account }) => account))),
    helps: live(about, (get) =>
      map(get(every), (list) =>
        list.flatMap((seen): Helped[] => {
          const as = helps(get, seen),
            { account } = seen;
          return as ? [{ ...as, who: { address: account.address, name: get(names).get(low(account.address)) ?? null }, account }] : [];
        }),
      ),
    ),
    key: derive((get): Known<MainKey | null> => {
      const now = get(deps.key),
        key = here(get);
      return 'value' in now ? { ...now, value: key ? shown(key) : null } : now;
    }),
    fuel: live(about, (get) => {
      const user = get(userId),
        own = get(mine),
        key = here(get);
      if (user === null) return FIRST;
      if (!has(own)) return own;
      // It has one purse for all the accounts it holds.
      const of = own.value.find(({ account }) => account.key === 'main')?.account;
      if (!of || !key) return { missing: 'unread', why: 'The main key isn’t on this device.' };
      const load = async (): Promise<ApiResult<ProtectedAccountCheck>> => {
        const data = (await chain()).callData({ do: 'alive', safe: of.address });
        return api().check({ chainId: of.chainId, from: key.address, data });
      };
      const now = answer(get(deps.read(`next-protected-fuel:${user}:${of.chainId}:${low(of.address)}:${low(key.address)}`, load, FUEL_MS)));
      if (!has(now)) return now;
      if (now.value.is !== 'good') return { missing: 'unread', why: AWAY };
      const { has: got, costs } = now.value;
      return {
        ...now,
        value: {
          asset: nativeCurrency(of.chainId)?.symbol ?? 'coin',
          has: ofUnits(BigInt(got), 18),
          low: BigInt(got) < BigInt(costs) * STOPS,
        },
      };
    }),
    async find(typed): Promise<Found | Refused> {
      const text = typed.trim(),
        name = text.replace(/^@/, '');
      if (/^0x/i.test(text) || !deps.byName.read()) {
        const to = readAddress(text);
        return 'refused' in to ? to : { who: { address: to.address, name: names.read().get(low(to.address)) ?? null }, odd: null };
      }
      if (!/^\w{3,32}$/.test(name)) return no('protected.name', 'Invalid name. Use 3 to 32 letters, digits or underscores.');
      const user = userId.read(),
        now = await deps.api().scopedRest('people-pay', `/v1/people/${name}/wallet`, peopleWalletSchema, { method: 'GET' });
      if (userId.read() !== user) return OTHER;
      if (!now.ok) return nobodyOf(now, name);
      // Another name than the one that was typed always comes with what changed.
      if (now.data.changed === null && low(now.data.handle) !== low(name)) return OTHER_NAME;
      const { handle, address, changed } = now.data,
        /** What they call this address themselves stays. An older @name doesn't. */
        own = names.read().get(low(address));
      return {
        who: { address, name: own && !own.startsWith('@') ? own : `@${handle}` },
        odd:
          changed === null
            ? null
            : changed.what === 'renamed'
              ? `@${changed.typed} is called @${handle} now.`
              : `The name @${handle} now belongs to someone else than before. Check with them first.`,
      };
    },
    again: refresh,
    makeKey: () => keep(makeMainKey),
    findKey: () => keep(findMainKey),
    review,
    send(reviewed, step = () => undefined) {
      const s = sealed.get(reviewed);
      if (!s) return Promise.resolve(refuse(LATE));
      if (s.going) return s.going;
      const isNew = s.order.do === 'protect';
      if (isNew) newest.set({ is: 'known', value: { user: s.user, account: null }, at: 0 });
      s.going = deliver(reviewed, s, step)
        .catch((): ProtectedOutcome => LOST)
        .then((out) => {
          // Pressed again it goes again: nothing went, or it is a stop, of which a second one does no harm.
          if (out.result === 'refused' || (out.result === 'unanswered' && isUrgent(s))) s.going = null;
          return out;
        })
        .finally(() => {
          s.out.done(false);
          if (isNew && valueOf(newest.read())?.account === null) newest.set({ is: 'known', value: null, at: 0 });
        });
      return s.going;
    },
    out: (reviewed) => sealed.get(reviewed)?.out.is ?? Promise.resolve(false),
    async fill() {
      const [at, user, to] = [place.read(), userId.read(), wallet.read()];
      if (user === null) return OTHER;
      if (!has(at) || !at.value) return UNREAD;
      if (to === null) return NO_WALLET;
      const now = await api().fill(at.value.chainId, to);
      if (userId.read() !== user) return OTHER;
      if (!now.ok) return refusalOf(now);
      deps.filled?.();
      return true;
    },
    async takesIn(address) {
      const [at, user, get] = [place.read(), userId.read(), ((one) => one.read()) as Get];
      if (user === null) return OTHER;
      if (!has(at) || !at.value) return UNREAD;
      const later = notYet(get) ?? (await straysNow(wallet.read()));
      if (later) return later;
      const { chainId } = at.value,
        now = await api().look({ chainId, account: address, tokens: [] });
      if (userId.read() !== user) return OTHER;
      if (!now.ok) return UNREAD;
      const network = networkLabel(chainId).name,
        one = accountOf({ chainId, account: address, network }, now.data, reads(get, chainId), mineNow(get, address, []));
      if (!one) return no('protected.none', 'There is no longer a protected account at this address. Nothing was sent.');
      const closed = closedWords(one);
      if (closed === null) return true;
      refresh();
      return no('protected.closed', `${closed} Nothing was sent.`);
    },
    async follow(address) {
      const at = place.read(),
        to = readAddress(address);
      if (!has(at) || !at.value) return UNREAD;
      if ('refused' in to) return to;
      const user = userId.read(),
        now = await api().look({ chainId: at.value.chainId, account: to.address, tokens: [] });
      if (userId.read() !== user) return OTHER;
      if (!now.ok) return refusalOf(now);
      if (!now.data.state)
        return no('protected.none', 'There is no protected account at this address. Check it, or ask a friend for the link.');
      const said = valueOf(deps.theirs.read()) ?? [];
      deps.theirs.set([to.address, ...said.filter((one) => !same(one, to.address))].slice(0, 8));
      // Our service warns them only if the account names a wallet or a key of theirs. That it doesn't is no reason not to bring them back.
      await api().follow({ chainId: at.value.chainId, account: to.address, shown: shownHere((one) => one.read()) ?? undefined });
      refresh();
      return true;
    },
    async warn(address) {
      const at = place.read(),
        user = userId.read(),
        list = every.read(),
        get: Get = (one) => one.read();
      if (user === null) return OTHER;
      if (!has(at) || !at.value || !has(list)) return UNREAD;
      const account = oneOf(list.value, address)?.account;
      if (!account) return no('protected.none', 'There is no protected account here.');
      const byKey = account.key === 'main' || account.key === 'next';
      if (byKey && !shownHere(get)) {
        const found = await keep(findMainKey);
        if ('refused' in found) return found;
      }
      const kept = byKey
        ? await api().follow({ chainId: at.value.chainId, account: account.address, shown: shownHere(get) ?? undefined })
        : await followAs(user, at.value, account.address);
      if (userId.read() !== user) return OTHER;
      if (!kept.ok) return kept.code === 'protocol.protected_account_not_in_it' ? NOT_SHOWN : refusalOf(kept);
      refresh();
      return true;
    },
    async drop(address) {
      const at = place.read(),
        user = userId.read(),
        list = every.read();
      if (user === null) return OTHER;
      if (!has(at) || !at.value || !has(list)) return UNREAD;
      const account = oneOf(list.value, address)?.account;
      if (!account) return no('protected.none', 'There is no protected account here.');
      const gone = await api().unfollow({ chainId: at.value.chainId, account: account.address });
      if (userId.read() !== user) return OTHER;
      if (!gone.ok) return refusalOf(gone);
      deps.theirs.set((valueOf(deps.theirs.read()) ?? []).filter((one) => !same(one, account.address)));
      refresh();
      return true;
    },
    async help(address, name) {
      const at = place.read(),
        to = readAddress(address),
        all = wallets((one) => one.read()).filter((one) => one !== null);
      if ('refused' in to) return to;
      if (!has(at) || !at.value) return UNREAD;
      const user = userId.read();
      if (user === null) return OTHER;
      if (all.length === 0) return NO_WALLET;
      const { chainId } = at.value,
        now = await api().look({ chainId, account: to.address, tokens: [] });
      if (userId.read() !== user) return OTHER;
      if (!now.ok) return refusalOf(now);
      const { state } = now.data;
      if (!state) return no('protected.none', 'There is no protected account at this address. Ask your friend for the link again.');
      const allowed = (state.allowances ?? []).some((one) => all.some((x) => same(one.who, x)));
      if (!allowed && ![...state.guardians, state.heir].some((one) => all.some((x) => same(one, x))))
        return no(
          'protected.not_named',
          `This account doesn’t name your wallet ${all[0]}. Tell your friend. Otherwise they rely on a wallet that isn’t yours.`,
        );
      // A friend only signs. An heir has to ask for it and take it, so they learn now that they couldn't, while their friend can still name another.
      const later =
        allowed || state.guardians.some((one) => all.some((x) => same(one, x)))
          ? null
          : (notYet((one) => one.read()) ?? (await straysNow(wallet.read())));
      if (later) return later;
      const kept = await followAs(user, at.value, to.address);
      if (userId.read() !== user) return OTHER;
      if (!kept.ok) return kept.code === 'protocol.protected_account_not_in_it' ? NOT_SHOWN : refusalOf(kept);
      // A name that is refused, because somebody else has it here, costs the name and never the account.
      if (name.trim()) await deps.call(to.address, name.trim());
      refresh();
      return true;
    },
    async ask(account, old) {
      const now = await fresh();
      if ('refused' in now) return now;
      const one = oneOf(now.mine, account) ?? oneOf(now.looked, account);
      if (!one) return no('protected.none', 'Choose the protected account first.');
      const owns = one.account.key === 'main' || one.account.key === 'wallet',
        newKey = one.account.key === 'wallet' ? wallet.read() : (here((x) => x.read())?.address ?? null);
      if (newKey === null) return no('protected.no_key', 'Create a new main key on this device first.');
      // The key it has needs them only against others of them.
      if (owns && !one.account.next?.overrules)
        return no('protected.has_key', 'This device already holds the main key. No recovery needed.');
      if (one.account.need === 0) return no('protected.no_guardians', 'This account has no friends named, so nobody can name a new key.');
      const overrules = !owns && old === 'taken';
      if (!owns && !overrules && isClaimed(one.account)) return CLAIMED;
      if (overrules && one.account.overrule === 0)
        return no(
          'protected.last_word',
          'Your settings give the main key the final say. Your friends can claim the account but can’t overrule the key.',
        );
      const last = requestFor(account),
        still = last && last.overrules === overrules && last.until > one.view.now + DAY / 24;
      if (still && same(last.newKey, newKey)) return last;
      const request: Request = {
        chainId: one.account.chainId,
        account: one.account.address,
        newKey,
        overrules,
        until: asksUntil(one.view.now),
      };
      keepRequest(account, request);
      return request;
    },
    mine: derive((get): Known<readonly Request[]> => {
      const now = get(deps.requests),
        { list, whole } = get(askedAll);
      return 'value' in now ? { is: whole ? now.is : 'old', value: list, at: now.at } : now;
    }),
    draft: deps.draft,
    paying,
    keep: (draft) => deps.draft.set(draft),
    asked: (request) => asked(textOf(request)),
    async vouch({ request, for: seenFor, owner: seenOwner, claim }) {
      const user = userId.read(),
        signer = wallet.read(),
        at = place.read();
      if (user === null) return refuse(OTHER);
      if (signer === null) return refuse(NO_WALLET);
      if (!has(at) || !at.value || at.value.chainId !== request.chainId) return refuse(UNREAD);
      const asks = input(request),
        now = await api().vouched(asks);
      if (!now.ok) return refuse(refusalOf(now));
      if (now.data.claim === null) return refuse(no('protected.answered', 'This request has ended. Nothing was signed.'));
      const owner = await api().look({ chainId: request.chainId, account: request.account, tokens: [] });
      if (!owner.ok) return refuse(refusalOf(owner));
      if (isSettled(owner.data.state, request)) {
        refresh();
        return refuse(no('protected.answered', 'This request has ended. Nothing was signed.'));
      }
      const owns = owner.data.state?.owner ?? null;
      if (!same(owns, seenOwner) || now.data.claim !== claim || (seenFor === 'stand with') !== same(owns, request.newKey)) {
        refresh();
        deps.again(`next-protected-vouched:${user}:${textOf(request)}`);
        return refuse(ASKED_ANEW);
      }
      const { recoveryTyped, standingTyped } = await chain(),
        what = { ...asks, keeper: at.value.keeper, claim },
        typedData = seenFor === 'stand with' ? standingTyped(what) : recoveryTyped(what),
        out = await deps.sign({ kind: 'typedData', typedData }, request.chainId);
      if (out.status !== 'signed')
        return refuse(
          out.status === 'rejected'
            ? no('next.wallet_rejected', 'Rejected in your wallet. Nothing was signed.')
            : no(
                'next.wallet_failed',
                out.status === 'failed' && out.reason === 'not_connected' ? out.message : 'Your wallet didn’t sign. Try again.',
              ),
        );
      if (userId.read() !== user) return refuse(OTHER);
      const kept = await api().vouch({ ...asks, signer, signature: out.signature });
      if (!kept.ok) return refuse(refusalOf(kept));
      // From now on they hear what becomes of it. That it failed changes nothing about their word.
      if (userId.read() !== user) return { result: 'done', words: 'Signed.' };
      const heard = await followAs(user, at.value, request.account);
      refresh();
      deps.again(`next-protected-vouched:${user}:${textOf(request)}`);
      return {
        result: 'done',
        words: `Signed. Your friend can see it now.${heard.ok ? '' : ' Ask them about the outcome: our warnings aren’t on for you.'}`,
      };
    },
  };
}
