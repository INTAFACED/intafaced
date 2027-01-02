/**
 * What the money rooms read, each through the person's own session and under their own key: nothing here can answer for somebody else.
 * They are today's reads (`features/money`, `features/protocol`, `features/trade`), without the screens around them.
 */
import { BANK_PARTNER_HOLDS } from '@intafaced/contracts/bank-partner-holds-procedures';
import { BANK_PAY_YOURSELF_SUMMARY } from '@intafaced/contracts/bank-pay-yourself-procedures';
import { BANK_SPACES_LIST, type BankSpace } from '@intafaced/contracts/bank-spaces-list';
import type { VenueStatus } from '@intafaced/contracts/protocol-venue-account';
import { partnerReadOf } from '../../../features/money/screen/partner-read';
import {
  readWallet,
  walletTokens,
  type NodeReadAll,
  type WalletRead,
  type WalletToken,
} from '../../../features/money/screen/where-it-sits';
import {
  APP_CHAIN_ID,
  createEmbeddedWalletApi,
  createProtocolApi,
  createVenueAccountApi,
  createVenueWalletApi,
  depositCoin,
  embeddedWalletClient,
  nativeCurrency,
  networkLabel,
  doorIn,
  type DoorIn,
} from '../../../features/protocol/plain';
import { reloadVenueReads } from '../../../features/trade/venue/shared-read';
import { asksOnceConnected } from '../../../shared/account-stands';
import type { ApiClient, ApiResult } from '../../../shared/api';
import { ANY_COINS } from '../../base/total';
import type { Aside, Coin, Network, Spending } from './have';
import { withPlace } from './place-dollars';
import { goesThroughUs, handsIn } from '../moves/sending/hands-in';
import { answered, api, madeWallet, owner, probably, read, userId, venueSays, walletNow } from '../services';
import { all, has, LOADING, map, opensWallet, perKey, type Answer, type Get, type Store } from '../store';

const SIGN_IN = { missing: 'unread', why: 'Sign in to see it.' } as const;

/** A read that failed is asked for again after this long, also one that is otherwise only asked for every minute: until then its place stands empty. */
const FAILED_MS = 10_000;
/** One read about the signed-in person, repeated while somebody watches it. The key holds who they are, so nobody gets another's answer. */
export function mine<T>(name: string, load: (signal: AbortSignal) => Promise<ApiResult<T>>, everyMs: number): (get: Get) => Answer<T> {
  const of = perKey((user) =>
    read(
      `next-${name}:${user}`,
      async (signal) => {
        const now = await load(signal);
        return now.ok ? { ok: true as const, data: { value: now.data, asOf: new Date().toISOString() } } : now;
      },
      everyMs,
      undefined,
      Math.min(everyMs, FAILED_MS),
    ),
  );
  return (get) => {
    const user = get(userId);
    return user === null ? SIGN_IN : answered(get(of(user)));
  };
}

const SLOW_MS = 60_000;
const WALLET_MS = 10_000;
const OTHER_NETWORK_MS = 20_000;

// ---------------------------------------------------------------- the ways in

/** The exchange with the terms of a deposit: the smallest one, how long it takes and what to look out for. */
const terms = mine<VenueStatus>('money-venue', (signal) => createVenueAccountApi(api.read()).status(signal), SLOW_MS);
export function depositRoute(get: Get): Answer<DoorIn | null> {
  const now = terms(get);
  if (!has(now)) return now;
  return { ...now, value: now.value.enabled && now.value.available ? doorIn(now.value) : null };
}

// ---------------------------------------------------------------- the wallet

const NO_POOLS_HERE = 'protocol.amm_factory_unset';
type Pools = Extract<Awaited<ReturnType<ReturnType<typeof createProtocolApi>['ammPairs']>>, { ok: true }>['data'];
/** The coins that have a pool on the app's own network. None were set up there: that is an answer. */
const pools = mine<Pools | null>(
  'money-pools',
  async (signal) => {
    const now = await createProtocolApi(api.read()).ammPairs(signal);
    return !now.ok && now.code === NO_POOLS_HERE ? { ok: true, data: null } : now;
  },
  SLOW_MS,
);

type Node = (method: 'eth_getBlockByNumber' | 'eth_getBalance' | 'eth_call', params: unknown[]) => Promise<unknown>;
function throughUs(via: string, chainId: number): { via: string; node: Node; all: NodeReadAll } {
  const { read, readAll } = createEmbeddedWalletApi(api.read());
  return { via, node: (method, params) => read(method, params, chainId), all: (asks) => readAll(asks, chainId) };
}
/**
 * Who can read this wallet on this network: the one we made for the person, or else the connected one while it is there itself. Ours is read by the same
 * line whether it is connected already or not, so that a page that opens doesn't begin again when it connects.
 */
function nodeOf(get: Get, address: string, chainId: number): { via: string; node: Node; all?: NodeReadAll } | 'loading' | null {
  const user = get(userId);
  const { data, failure } = user === null ? { data: null, failure: null } : get(madeWallet(user));
  const { wallet, provider } = data?.value ?? {};
  if (wallet && wallet.address.toLowerCase() === address && provider?.id === wallet.provider) {
    const client = embeddedWalletClient(provider, wallet, (...asked) => createEmbeddedWalletApi(api.read()).read(...asked));
    if (client)
      return {
        via: 'made',
        node: (method, params) => client.read(method, params, chainId),
        all: (asks) => createEmbeddedWalletApi(api.read()).readAll(asks, chainId),
      };
  }
  const open = get(walletNow);
  // Another one of theirs isn't open in this browser, so only our service can read it: it does for whoever has a wallet that we made.
  if (wallet && wallet.address.toLowerCase() !== address && open.address?.toLowerCase() !== address) return throughUs('beside', chainId);
  const byUs = goesThroughUs(get, address, chainId);
  if (byUs === 'loading') return 'loading';
  if (byUs) return throughUs('brought', chainId);
  if (open.connected && open.address?.toLowerCase() === address && open.chainId === chainId) {
    const { provider: theirs } = open.connected;
    return { via: 'connected', node: (method, params) => theirs.request({ method, params }) };
  }
  return user !== null && !data && !failure ? 'loading' : null;
}

/** So long the newest block that was asked for ahead counts as the newest. */
const HEAD_MS = 3_000;
const heads = new Map<string, { readonly at: number; block: Promise<unknown> | null }>();
/**
 * A wallet is read at one block, so that no coin counts twice, and that block has to be asked for first. While the list of its coins is still on its way,
 * the block already is too. Once for each line to a network, for the first read of a page.
 */
export function headAhead(line: string, node: Node): void {
  if (heads.has(line)) return;
  const asked = async () => node('eth_getBlockByNumber', ['latest', false]);
  heads.set(line, { at: Date.now(), block: asked().catch(() => null) });
}
/** The same line, which has that block at hand once. One that didn't come, or is of a while ago, is asked for as always. */
export const withHead =
  (line: string, node: Node): Node =>
  async (method, params) => {
    const head = method === 'eth_getBlockByNumber' ? heads.get(line) : undefined;
    const block = head?.block && Date.now() - head.at < HEAD_MS ? head.block : null;
    if (head) head.block = null;
    return (await block) ?? node(method, params);
  };

type Seen = Extract<WalletRead, { ok: true }> & {
  /** The amount of a coin in here is the last one that could be read. */
  kept?: true;
  /** When all of it was read last. */
  keptAt?: number;
};
/** A coin that was read before and doesn't answer now keeps its last amount, the way a network that doesn't answer keeps all of them. */
export function withLast(now: Seen, last: Seen | null, tokens: readonly Pick<WalletToken, 'symbol'>[]): Seen {
  if (!last) return now;
  // by its address; without one, two coins of one name can't be told apart
  const before = now.unread.map((symbol, i) => {
    const token = now.missed?.[i];
    if (token === undefined) return !last.unread.includes(symbol) && tokens.filter((all) => all.symbol === symbol).length === 1;
    return !(last.missed ? last.missed.includes(token) : last.unread.includes(symbol));
  });
  if (!before.includes(true)) return now;
  const isIt = (row: Seen['rows'][number]) =>
    now.unread.some((symbol, i) => before[i] && row.symbol === symbol && (now.missed?.[i] === undefined || now.missed[i] === row.token));
  return {
    ...now,
    rows: [...now.rows, ...last.rows.filter(isIt)],
    unread: now.unread.filter((_, i) => !before[i]),
    ...(now.missed ? { missed: now.missed.filter((_, i) => !before[i]) } : {}),
    kept: true,
  };
}
const lineOf = (user: string, address: string, chainId: number, via: string) => `${user}:${address}:${chainId}:${via}`;
const kept = new Map<string, ReturnType<typeof read<{ value: Seen; asOf: string }>>>();
/** The balances of one address on one network. The key says who asked, whose address, where, through what and for which coins. */
function balancesOn(user: string, address: string, chainId: number, via: string, tokens: WalletToken[], everyMs: number) {
  // with their names: the amounts come back under them, and a dollar goes by the exchange's name only once the exchange has said which one it takes
  const key = `next-wallet:${user}:${address}:${chainId}:${via}:${tokens.map((one) => `${one.symbol}=${one.address ?? ''}`).join(',')}`;
  const known = kept.get(key);
  if (known) return known;
  let last: Seen | null = null;
  let whole = 0;
  const made = read<{ value: Seen; asOf: string }>(
    key,
    async (signal) => {
      // whoever can read it now: a wallet that was closed and opened again is another line to the network
      const by = nodeOf((one) => one.read(), address, chainId);
      const now =
        by === null || by === 'loading'
          ? { ok: false as const }
          : await readWallet(withHead(lineOf(user, address, chainId, by.via), by.node), chainId, address, tokens, by.all);
      // a newer one answered first
      if (now.ok && !signal.aborted) {
        const next = withLast(now, last, tokens);
        if (!next.kept) whole = Date.now();
        last = next.kept ? { ...next, keptAt: whole } : next;
        return { ok: true, data: { value: last, asOf: now.asOf } };
      }
      return { ok: false, reason: 'unreachable', message: 'The network didn’t answer.' };
    },
    everyMs,
    undefined,
    Math.min(everyMs, FAILED_MS),
  );
  kept.set(key, made);
  return made;
}

/** Reads the wallet now and not at its next turn: something in it has just moved. */
export const askWallet = (): void => {
  const user = userId.read();
  if (user !== null) reloadVenueReads(...[...kept.keys()].filter((key) => key.startsWith(`next-wallet:${user}:`)));
};

const same = (a: string | null, b: string | null | undefined) => a !== null && a.toLowerCase() === b?.toLowerCase();

/** The coin that the exchange takes in, by the exchange's own name for it. */
export const takenName = (route: Pick<DoorIn, 'asset'> | null | undefined): string => (route ? depositCoin(route) : 'USDC');
export type WalletChainState =
  | {
      readonly chainId: number;
      readonly state: Answer<Seen>;
      readonly sure: (token: string | null) => boolean;
      readonly listed: Answer<Pools | null> | null;
    }
  | { readonly chainId: number; readonly state: Exclude<Answer<never>, { value: never }>; readonly sure: null; readonly listed: null };

/** Per-chain raw wallet balance reads (`next-wallet:...`), shared by `wallet` and `pursesGlance` so RPC calls never duplicate. */
export function walletReads(
  get: Get,
): { readonly up: Extract<ReturnType<typeof venueSays.read>, { value: unknown }>['value']; readonly chains: WalletChainState[] } | null {
  const [user, { address }, says] = [get(userId), get(owner), get(venueSays)];
  if (user === null || address === null) {
    // whose wallet it is, is on its way: the list of coins to look for in it is the same for everybody
    if (get(probably)) pools(get);
    return null;
  }
  const up = has(says) && says.value ? withPlace(get, says.value) : null;
  const here = up?.chainId ?? APP_CHAIN_ID;
  const route = doorIn(up);
  // Asked for beside what the exchange says of itself, and not after it: neither needs the other.
  const onOurs = pools(get);
  const chains = [...new Set([here, APP_CHAIN_ID])].map((chainId): WalletChainState => {
    const by = nodeOf(get, address, chainId);
    const listed = chainId === APP_CHAIN_ID ? onOurs : null;
    const waits = !has(says) || (listed !== null && !has(listed) && listed.missing === 'loading');
    if (waits && by !== null && by !== 'loading') headAhead(lineOf(user, address, chainId, by.via), by.node);
    // before the exchange has said which coin it takes, the dollars here would stand as a coin without a price, and be missing from the total
    if (!has(says)) return { chainId, state: says, sure: null, listed: null };
    if (waits || by === 'loading') return { chainId, state: LOADING, sure: null, listed: null };
    if (by === null)
      return { chainId, state: { missing: 'unread', why: 'Nothing here can read your wallet on this network.' }, sure: null, listed: null };
    const gas = nativeCurrency(chainId);
    const list = listed && has(listed) && listed.value ? { status: 'ready' as const, data: listed.value } : { status: 'failed' as const };
    const payouts = up?.withdrawalNetworks;
    const sure = (token: string | null) =>
      token === null ||
      (route?.chainId === chainId && same(token, route.token)) ||
      (payouts ?? []).some((to) => to.chainId === chainId && same(token, to.token));
    // what the exchange takes in and pays out goes by the exchange's name for it, whatever its own contract calls itself
    const dollar = takenName(route);
    const tokens = (walletTokens(gas, list, { chainId, deposit: route, ...(payouts ? { payouts } : {}) }) ?? []).map((one) =>
      one.address !== null && sure(one.address) ? { ...one, symbol: dollar } : one,
    );
    const now = answered(get(balancesOn(user, address, chainId, by.via, tokens, chainId === here ? WALLET_MS : OTHER_NETWORK_MS)));
    return { chainId, state: now, sure, listed };
  });
  return { up, chains };
}

/** The person's wallet on the exchange's network, and on the app's own where that is another one. */
export function wallet(get: Get): Network[] {
  const read = walletReads(get);
  if (read === null) return [];
  const { up, chains } = read;
  const hands = get(handsIn);
  return chains.map(({ chainId, state, sure, listed }): Network => {
    const { name } = networkLabel(chainId);
    const gas = nativeCurrency(chainId);
    const byUs = has(hands) && hands.value?.brought && hands.value.chainId === chainId ? hands.value.token : null;
    const none = (coins: Network['coins']): Network => ({
      chainId,
      name,
      coins,
      unread: [],
      gas: gas?.symbol ?? null,
      ...(byUs ? { byUs } : {}),
      ...(up?.venue.practice ? { play: true } : {}),
    });
    if (!has(state) || sure === null) return none(state as Network['coins']);
    const coins = state.value.rows.map(({ symbol, token, amount }): Coin => ({ asset: symbol, amount, sure: sure(token), token }));
    const unlisted = listed !== null && !has(listed) ? [ANY_COINS] : [];
    const late = state.late || state.value.kept === true;
    const block = Number(state.value.block);
    return {
      ...none({ value: coins, at: state.value.keptAt ?? state.at, ...(late ? { late } : {}) }),
      unread: [...state.value.unread, ...unlisted],
      ...(!late && Number.isSafeInteger(block) && block > 0 ? { block } : {}),
    };
  });
}

/** Those they ever connected for trading here and didn't take away again. */
const connections = mine('money-wallets', (signal) => createVenueWalletApi(api.read()).status(signal), SLOW_MS);
/** Every wallet of theirs that our service knows, each once: the ones we made, and those they brought. */
export function theirWallets(get: Get): readonly { readonly address: string; readonly ours: boolean }[] {
  const user = get(userId);
  if (user === null) return [];
  const { wallet, first } = get(madeWallet(user)).data?.value ?? {};
  const brought = connections(get);
  const all = new Map<string, boolean>();
  for (const one of has(brought) ? brought.value.connections : []) if (one.status !== 'blocked') all.set(one.address.toLowerCase(), false);
  for (const one of [wallet, first?.wallet]) if (one) all.set(one.address.toLowerCase(), true);
  return [...all].map(([address, ours]) => ({ address, ours }));
}

/** Who the wallets of `theirWallets` are, once every list of them has answered. `home`: the one we made, which Pay and savings use. */
export function walletsRead(get: Get): Answer<{
  readonly all: ReturnType<typeof theirWallets>;
  readonly home: string | null;
  /** Those they brought that our service doesn't let in any more: nobody reads them, and what lies there is still theirs. */
  readonly blocked: readonly string[];
}> {
  const user = get(userId);
  if (user === null) return SIGN_IN;
  const [made, brought] = [answered(get(madeWallet(user))), connections(get)];
  const home = has(made) ? (made.value?.wallet?.address.toLowerCase() ?? null) : null;
  return all([made, brought], () => {
    const ours = theirWallets(get);
    const blocked = (has(brought) ? brought.value.connections : []).flatMap(({ address, status }) => {
      const low = address.toLowerCase();
      return status === 'blocked' && !ours.some((one) => one.address === low) ? [low] : [];
    });
    return { all: ours, home, blocked };
  });
}
// Somebody has just allowed trading with a wallet: the list of before doesn't have it, and its money would be missing until the next turn.
asksOnceConnected(() => {
  const user = userId.read();
  if (user !== null) reloadVenueReads(`next-money-wallets:${user}`);
});
/**
 * Whether the exchange may be asked for the trading account of that wallet. `never`: it was never connected, so it has none. `off`: it may not be asked
 * (any more), and money can lie there all the same. The wallet we made needs no connection, and is on no list of them.
 */
export const connectedAs = (get: Get, address: string): Answer<'yes' | 'never' | 'off'> =>
  map(connections(get), ({ connections: all, made }) => {
    const is = [...all, ...(made ? [made] : [])].find((one) => one.address.toLowerCase() === address);
    if (is) return is.status === 'blocked' || is.status === 'disconnected' ? 'off' : 'yes';
    return theirWallets(get).some((one) => one.ours && one.address === address) ? 'off' : 'never';
  });
/** What our service said already of the wallet it made, also while the others are still being read. */
export const homeNow = (get: Get): string | null => {
  const user = get(userId);
  return (user === null ? null : get(madeWallet(user)).data?.value?.wallet?.address.toLowerCase()) ?? null;
};

// A total over all their wallets looks at each of them as if it were the open one (`store.ts`).
opensWallet(owner, (address) => ({ address, unknown: false }) as ReturnType<typeof owner.read>);

/** The same reads, asked as if that wallet were the open one. */
export const asOpen =
  (get: Get, address: string): Get =>
  <U>(one: Store<U>): U =>
    one === (owner as Store<unknown>) ? ({ address, unknown: false } as U) : get(one);

// ---------------------------------------------------------------- Spending

/** So long an account that held money can't have become none: a partner that has just started again knows nobody for a minute or two, and says so. */
const FORGOT_MS = 10 * 60_000;
type Kept = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
/**
 * Money somebody had a moment ago doesn't vanish because its account does. Such an answer counts as none at all, so the last one stands and is called old.
 * An account that says zero by itself is believed: it was emptied. Kept in the browser, so that a page loaded again in that minute says the same.
 */
export function partnerMemory(user: string, box: Kept = localStorage) {
  const name = `if.next.partner-held.${user}`;
  let forgot = false;
  const heldAt = (): number => {
    try {
      return Number(box.getItem(name)) || 0;
    } catch {
      return 0;
    }
  };
  return (now: ApiResult<BankSpace[]>): ApiResult<BankSpace[]> => {
    if (!now.ok) return now;
    const held = partnerReadOf(now.data, null);
    const money = held.state === 'read' && held.rows.length > 0;
    forgot = !money && (forgot || held.state !== 'read') && Date.now() - heldAt() < FORGOT_MS;
    if (forgot) return { ok: false, reason: 'unreachable', message: 'Spending couldn’t be read.' };
    try {
      if (money) box.setItem(name, String(Date.now()));
      else box.removeItem(name);
    } catch {
      // full, or a private window: then only this page's own last answer stands
    }
    return now;
  };
}
const memoryOf = perKey((user) => partnerMemory(user));

/** Verification can finish without a new session. Remember a refusal across room changes for at most a minute. */
const FORBIDDEN_MS = 60_000;
type Refusal = Extract<ApiResult<BankSpace[]>, { ok: false }>;
let refused: { user: string; client: ApiClient; answer: Refusal; until: number } | null = null;

async function listSpaces(client: ApiClient, user: string | null, signal: AbortSignal) {
  if (refused && refused.user === user && refused.client === client && Date.now() < refused.until) return refused.answer;
  refused = null;
  const answer = await client.call(BANK_SPACES_LIST, { limit: 200 }, { signal });
  if (!signal.aborted && user !== null && !answer.ok && answer.status === 403) {
    refused = { user, client, answer, until: Date.now() + FORBIDDEN_MS };
  }
  return answer;
}

/** The accounts at the payment partner. Null: this person can't have one before they are verified. */
const spaces = mine<BankSpace[] | null>(
  'money-spaces',
  async (signal) => {
    const user = userId.read();
    const said = await listSpaces(api.read(), user, signal);
    const now = user === null ? said : memoryOf(user)(said);
    if (now.ok) return now;
    const failed = partnerReadOf(null, now);
    return failed.state === 'unread' && failed.verify ? { ok: true, data: null } : now;
  },
  WALLET_MS,
);
const holds = mine('money-partner-holds', (signal) => api.read().call(BANK_PARTNER_HOLDS, undefined, { signal }), WALLET_MS);
/**
 * The account at the partner opens with the first money that comes in. Somebody the bank already names an address for has an empty one, so that the way
 * in is there before it. Its bank has no name to read until then: `payIn.label` marks a test bank and is never shown.
 * Null: the bank names no address, or doesn't say.
 */
function beforeFirst(get: Get): Answer<Spending> | null {
  const now = summary(get);
  if (!has(now)) return now.missing === 'loading' ? LOADING : null;
  return 'unset' in now.value.payIn ? null : { ...now, value: { label: 'Partner bank', coins: [], leaves: [], aside: [] } };
}
/**
 * Spending as a place. Where people's dollars lie in their own wallet it takes nothing in, so it is there only as long as something lies in it: nobody new
 * ever has one, and whoever had one has it until it is empty. What it did before stays readable, which is what `spendingKept` is for.
 */
export function spending(get: Get): Answer<Spending> | null {
  const now = spendingKept(get);
  if (now === null || !has(now)) return now;
  const { coins, aside = [] } = now.value;
  if ([...coins, ...aside.map(({ coin }) => coin)].some(({ amount }) => /[1-9]/.test(amount))) return now;
  const says = summary(get);
  if (!has(says)) return says.missing === 'loading' ? LOADING : now;
  return says.value.dollarsIn === 'wallet' && !says.value.credits.some(({ status }) => status === 'pending') ? null : now;
}
/** The account at the payment partner, also where it is empty and no place any more: its lists still tell of what was paid from it. */
export function spendingKept(get: Get): Answer<Spending> | null {
  const now = spaces(get);
  if (!has(now)) return now;
  if (now.value === null) return null;
  const held = partnerReadOf(now.value, null);
  if (held.state === 'none') return beforeFirst(get);
  if (held.state !== 'read') return null;
  const sure = (rows: readonly { asset: string; amount: string }[]) => rows.map((one): Coin => ({ ...one, sure: true }));
  const may = holds(get);
  if (!has(may) && may.missing === 'loading') return LOADING;
  const known = has(may) && may.value.held ? may.value.balances : null;
  const leaves = known?.every((one) => one.withdrawable !== null)
    ? sure(known.map((one) => ({ asset: one.assetId, amount: one.withdrawable! })))
    : null;
  const aside = now.value.flatMap(({ id, assetId, balance, heldAt, setAside: why }): Aside[] => {
    if (!why || !heldAt || !/[1-9]/.test(balance)) return [];
    const due = Date.parse(why.dueAt ?? '');
    return [
      {
        id,
        for: why.for === 'card' ? 'card' : 'bills',
        ...(why.name && Number.isFinite(due) ? { bill: { name: why.name, due } } : {}),
        coin: { asset: assetId, amount: balance, sure: true },
      },
    ];
  });
  const day = has(may) && may.value.held ? may.value.day : null;
  return { ...now, value: { label: held.label, coins: sure(held.rows), leaves, aside, ...(day ? { day } : {}) } };
}

/** Read as often as the balances beside it: what is on its way into Spending is in the total only as long as it isn't in the balance yet. */
export const summary = mine('money-pay-yourself', (signal) => api.read().call(BANK_PAY_YOURSELF_SUMMARY, undefined, { signal }), WALLET_MS);
type Summary = Extract<Awaited<ReturnType<typeof tillNow>>, { ok: true }>['data'][0];
export interface Into {
  readonly address: string;
  readonly chainId: number;
  readonly token: string;
  readonly decimals: number;
  readonly asset: string;
  /** How many blocks later it can be spent. */
  readonly blocks: number;
  /** What the partner keeps of it. Null: nobody said it. */
  readonly fee: string | null;
}
const intoOf = ({ payIn, partnerFee }: Summary): Into | null =>
  'unset' in payIn
    ? null
    : {
        address: payIn.address.toLowerCase(),
        chainId: payIn.chainId,
        token: payIn.token.toLowerCase(),
        decimals: payIn.tokenDecimals,
        asset: payIn.asset,
        blocks: payIn.confirmations,
        fee: partnerFee,
      };
/** Dollars lie in the own wallet here, so nothing is offered to go into Spending. */
export function staysHome(get: Get): boolean {
  const now = summary(get);
  return has(now) && now.value.dollarsIn === 'wallet';
}
/** Where a payment into Spending arrives, or null while it takes none in. */
export function intoSpending(get: Get): Answer<Into | null> {
  const now = summary(get);
  return has(now) ? { ...now, value: intoOf(now.value) } : now;
}
/** What came into Spending from outside or from the person's other places since the bank last started. */
export function credits(get: Get): Answer<Summary['credits']> {
  const now = summary(get);
  return has(now) ? { ...now, value: now.value.credits } : now;
}
/** Both answers of the bank, this second. */
async function tillNow() {
  const [now, held] = await Promise.all([
    api.read().call(BANK_PAY_YOURSELF_SUMMARY, undefined),
    api.read().call(BANK_PARTNER_HOLDS, undefined),
  ]);
  if (!now.ok) return now;
  return held.ok ? { ok: true as const, data: [now.data, held.data] as const } : held;
}
type Held = Extract<Awaited<ReturnType<typeof tillNow>>, { ok: true }>['data'][1];
/** An account that lists no such coin holds none. */
function mayLeaveOf(held: Held, asset: string): string | null {
  if (!held.held) return null;
  const row = held.balances.find((one) => one.assetId === asset);
  return row ? row.withdrawable : '0';
}
/** What may leave Spending in the coin it takes in, and where it takes it in. Null: it takes none in. */
export async function askTill() {
  const now = await tillNow();
  if (!now.ok) return now;
  const [bank, held] = now.data;
  const into = intoOf(bank);
  return { ok: true as const, data: into && { into, leaves: mayLeaveOf(held, into.asset), credits: bank.credits } };
}
export function till(get: Get): Answer<{ readonly into: Into; readonly leaves: string | null } | null> {
  const [into, held] = [intoSpending(get), holds(get)];
  if (!has(into)) return into;
  if (into.value === null) return { ...into, value: null };
  if (!has(held)) return held;
  return { ...into, value: { into: into.value, leaves: mayLeaveOf(held.value, into.value.asset) } };
}
