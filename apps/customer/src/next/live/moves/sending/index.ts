/** Moving money between trading and the wallet, and to somebody, joined to today's services: the same doors, checks and signatures. */
import { IDENTITY_KYC_STATUS } from '@intafaced/contracts/identity-kyc-procedures';
import { INDEXER_EXPLORER_ADDRESS_SUMMARY } from '@intafaced/contracts/indexer-procedures';
import { has, type Answer, derive, type Get, live, LOADING, perKey } from '../../store';
import { compare, dec, sub, ZERO } from '../../../../data/decimal';
import { confirmWithStepUp } from '../../../../features/account/plain';
import { readWallet } from '../../../../features/money/screen/where-it-sits';
import {
  APP_CHAIN_ID,
  createExplorerApi,
  createVenueAccountApi,
  createVenueWalletApi,
  depositCoin,
  nativeCurrency,
  networkLabel,
} from '../../../../features/protocol/plain';
import { isContractCode } from '../../../../features/protocol/wallet/transfer';
import { walletHides } from '../../../../features/protocol/wallet/wallet-networks';
import { venueApi, type Acting, type VenueUp } from '../../../../features/trade/plain';
import { reloadAllVenueReads } from '../../../../features/trade/venue/venue-reads';
import type { Live } from '../../../plug';
import type { MoneyDraft, MoneyPreview, MoneyRefused, MoneyReviewed, MoneyReply, MoneyOutcome } from '../../../plug/money';
import * as account from '../../account';
import { quotes } from '../../market';
import { flying, places } from '../../money';
import { paidElsewhere } from '../../money/copied';
import { listed } from '../../money/lists';
import { names } from '../../money/named';
import { isFlying, peopleOf } from '../../money/moves';
import { isDollar } from '../../money/past';
import { askTill, depositRoute, spending, till, wallet, walletReads, type WalletChainState } from '../../money/reads';
import { refusedAs, type Refusal } from '../../orders/words';
import { answered, api, owner, read, userId, venueStatus, walletNow } from '../../services';
import type { Entry } from './book';
import { books, its, mine } from './own';
import { soonOf, type Soon } from './pace';
import { nodeFor, pay } from './pay';
import type { Known, Purse } from './person';
import { depositIn, rowOf, type Row } from './rows';
import type { createSending, Passed, Why } from './send';
import { keeperOf, type InFacts, type OutFacts, type TillFacts } from './ways';

const READING: Why = { why: 'Still being read. One moment.' };
const why = (one: Answer<unknown>): Why => ('why' in one ? { why: one.why } : READING);
const hides = (chainId: number): boolean => walletHides(walletNow.read().connected?.info.rdns, chainId);
/** Whether the wallet that is open here says itself that it is on another network than that one. */
const isElsewhere = (get: Get, address: string | null, chainId: number): boolean => {
  const now = get(walletNow);
  return !!now.connected && now.address?.toLowerCase() === address?.toLowerCase() && now.chainId !== null && now.chainId !== chainId;
};
const AWAY = 'Your wallet can’t be read right now.';
const UNKEPT: Why = { why: 'This browser can’t show what it sent before, so nothing can leave from here.' };

let sendMod: typeof import('./send') | null = null;
let sendModPromise: Promise<typeof import('./send')> | null = null;
const loadSendMod = () => (sendMod ? Promise.resolve(sendMod) : (sendModPromise ??= import('./send').then((m) => (sendMod = m))));

function hasPendingMoneyMoves(): boolean {
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      if (localStorage.key(i)?.startsWith('if.next.money.')) return true;
    }
  } catch {
    return true;
  }
  return false;
}

const outNow = derive((get): OutFacts | Why => {
  if (!sendMod) return READING;
  const [now, rows, { up }] = [account.summary(get), get(its), get(venueStatus)];
  if (!has(now)) return why(now);
  if (rows === null) return UNKEPT;
  const [cost, list] = [account.terms(now.value.asset)(get), account.withdrawals(get)];
  if (!has(cost)) return why(cost);
  if (!has(list)) return why(list);
  get(walletNow);
  const waits = sendMod.gone('trading', rows, list.value, Date.now());
  const open = account.heldPositions(get);
  const trades = has(open) && !open.late ? open.value : null;
  const facts = sendMod.outFacts(now.value, cost.value, { waits, exchange: keeperOf(up) ?? 'The exchange', hides, trades });
  return facts ?? { why: 'The exchange doesn’t say how much may leave, so nothing can leave right now.' };
});
const inNow = derive((get): InFacts | Why => {
  if (!sendMod) return READING;
  const [to, rows, { up }] = [depositRoute(get), get(mine), get(venueStatus)];
  if (!has(to)) return why(to);
  if (rows === null) return UNKEPT;
  const route = to.value;
  if (!route) return { why: 'The exchange takes no money from a wallet right now.' };
  const [coin, network] = [depositCoin(route), sendMod.networkOf(route)];
  const on = wallet(get).find((one) => one.chainId === route.chainId);
  if (!on) return READING;
  if (!has(on.coins)) {
    if (!('why' in on.coins)) return READING;
    // a wallet that is on the right network and just doesn't answer is never asked to switch to where it is
    return {
      why: isElsewhere(get, get(owner).address, route.chainId) ? `Your wallet is on another network. Switch it to ${network}.` : AWAY,
    };
  }
  const gas = nativeCurrency(route.chainId)?.symbol ?? on.gas ?? 'coin';
  if (on.unread.includes(coin) || on.unread.includes(gas)) return { why: AWAY };
  const holds = (asset: string) =>
    dec(
      (on.coins as { value: readonly { asset: string; amount: string; sure: boolean }[] }).value.find(
        (one) => one.asset === asset && one.sure,
      )?.amount,
    ) ?? ZERO;
  return {
    coin,
    exchange: keeperOf(up) ?? 'The exchange',
    route,
    network,
    may: sub(holds(coin), sendMod.gone(route, rows, [], Date.now())),
    gas: { coin: gas, has: holds(gas) },
  };
});

// ---------------------------------------------------------------- Spending

type Told = NonNullable<Extract<ReturnType<typeof till>, { value: unknown }>['value']>;
function tillFacts({ into, leaves }: Told, rows: readonly Entry[], { takes, mined }: Soon): TillFacts {
  const { up } = venueStatus.read();
  const may = dec(leaves);
  return {
    coin: into.asset,
    may: may === null ? null : sub(may, sendMod ? sendMod.gone('spending', rows, [], Date.now()) : ZERO),
    fee: dec(into.fee),
    door: {
      chainId: into.chainId,
      network: up?.deposit?.chainId === into.chainId && sendMod ? sendMod.networkOf(up.deposit) : networkLabel(into.chainId).name,
      token: into.token,
      decimals: into.decimals,
      address: into.address,
      blocks: into.blocks,
    },
    takes,
    mined,
  };
}
const NO_TILL: Refusal = { refused: 'next.no_route', words: 'Spending takes no money in and pays none out right now.' };
const tillGlance = derive((get): TillFacts | Why => {
  if (spending(get) === null) return { why: 'You have no Spending yet.' };
  const [now, rows, { address }] = [till(get), get(mine), get(owner)];
  if (!has(now)) return why(now);
  if (rows === null) return UNKEPT;
  if (now.value === null) return { why: NO_TILL.words };
  if (address === null) return { why: 'Open your wallet first: it signs.' };
  get(venueStatus);
  return tillFacts(now.value, rows, soonOf(now.value.into, get));
});

// ---------------------------------------------------------------- to somebody

type Token = Omit<Purse, 'has'>;
/** The coins that are known by their contract: each network's own, what the exchange takes in, and what it pays out. */
function tokensOf({ up }: { up: Pick<VenueUp, 'chainId' | 'deposit' | 'withdrawalNetworks'> | null }): Token[] {
  const route = up?.deposit ?? null;
  const dollar = route ? depositCoin(route) : 'USDC';
  return [...new Set([up?.chainId ?? APP_CHAIN_ID, APP_CHAIN_ID])].flatMap((chainId): Token[] => {
    const own = nativeCurrency(chainId);
    const base = {
      chainId,
      network: route?.chainId === chainId && sendMod ? sendMod.networkOf(route) : networkLabel(chainId).name,
    };
    const paid = [
      ...(route?.chainId === chainId ? [{ token: route.token, tokenDecimals: route.tokenDecimals }] : []),
      ...(up?.withdrawalNetworks ?? []).filter((one) => one.chainId === chainId),
    ];
    const coins = new Map(paid.map((one) => [one.token.toLowerCase(), one.tokenDecimals]));
    return [
      ...(own ? [{ ...base, coin: own.symbol, token: null, decimals: own.decimals }] : []),
      ...[...coins].map(([token, decimals]) => ({ ...base, coin: dollar, token, decimals })),
    ];
  });
}
const coins = derive((get): readonly string[] => [...new Set(tokensOf(get(venueStatus)).map((one) => one.coin))]);
/** What the networks say of those coins this second. A network that nobody here can read leaves its coins unread. */
async function pursesNow(address: string): Promise<readonly Purse[] | Refusal> {
  const { up } = venueStatus.read();
  const tokens = tokensOf({ up });
  const rows = await Promise.all(
    [...new Set(tokens.map((one) => one.chainId))].map(async (chainId): Promise<Purse[]> => {
      const here = tokens.filter((one) => one.chainId === chainId);
      const node = nodeFor(address, chainId);
      // each under its own name: two coins can be called the same
      const asked = here.map((one) => ({ address: one.token, symbol: one.token ?? 'own', decimals: one.decimals }));
      const now = node ? await readWallet(node, chainId, address, asked) : null;
      return here.map((one, i) => {
        const name = asked[i]!.symbol;
        if (!now?.ok || now.unread.includes(name)) return { ...one, has: null };
        return { ...one, has: dec(now.rows.find((row) => row.symbol === name)?.amount ?? '0') };
      });
    }),
  );
  return rows.flat();
}
/**
 * Projects shared `next-wallet:...` reads into sending purses. A stale (`late`) or partially retained (`kept`) wallet read
 * returns `has: null` (unknown) so old balances are never treated as spendable.
 */
export function pursesFromReads(
  up: Pick<VenueUp, 'chainId' | 'deposit' | 'withdrawalNetworks'> | null,
  chains: readonly WalletChainState[],
): readonly Purse[] {
  const byChain = new Map(chains.map((one) => [one.chainId, one.state]));
  return tokensOf({ up }).map((one): Purse => {
    const chain = byChain.get(one.chainId);
    if (!chain || !has(chain) || chain.late || chain.value.kept) return { ...one, has: null };
    const match = chain.value.rows.find((row) => (row.token?.toLowerCase() ?? null) === (one.token?.toLowerCase() ?? null));
    if (match) return { ...one, has: dec(match.amount) };
    if (chain.value.unread.includes(one.coin)) return { ...one, has: null };
    return { ...one, has: ZERO };
  });
}

/** Reuses `money/reads.ts`'s shared `next-wallet:...` RPC reads instead of running a duplicate `next-purses` poll. */
const pursesGlance = derive((get): readonly Purse[] | Why => {
  const { address } = get(owner);
  if (address === null) return { why: 'Open your wallet first: it signs.' };
  if (get(userId) === null) return { why: 'Sign in first.' };
  const read = walletReads(get);
  if (read === null || read.chains.some((one) => !has(one.state) && one.state.missing === 'loading')) return READING;
  return pursesFromReads(read.up, read.chains);
});

const othersGlance = derive((get) =>
  wallet(get).flatMap(({ coins }) => (has(coins) ? coins.value.filter((one) => !one.sure && isDollar(one.asset)) : [])),
);

/** Our service sends money out of trading to somebody only for a person it has verified, and says so again when it is asked to. */
const levelOf = perKey((user) =>
  read(
    `next-level:${user}`,
    async (signal) => {
      const now = await api.read().call(IDENTITY_KYC_STATUS, { limit: 1 }, { signal });
      return now.ok ? { ok: true as const, data: { value: now.data.tier !== 'none', asOf: new Date().toISOString() } } : now;
    },
    60_000,
  ),
);
const level = derive((get): Answer<boolean> => {
  const user = get(userId);
  return user === null ? { missing: 'unread', why: 'Sign in first.' } : answered(get(levelOf(user)));
});
const people = derive((get): Answer<Known> => {
  const now = get(listed);
  if (!has(now)) return now;
  const { moved, gaps, passages } = now.value;
  const whole = gaps.length === 0 && passages.every((one) => one.from !== null);
  return { ...now, value: { to: peopleOf(moved).map((one) => one.address.toLowerCase()), whole } };
});

const WAIT_MS = 5_000;
/** What is known within a few seconds. Null: it couldn't be read by then. */
function soon<T>(store: { read(): Answer<T>; watch(onChange: () => void): () => void }): Promise<T | null> {
  return new Promise((resolve) => {
    let stop: () => void = () => undefined;
    const end = (value: T | null) => {
      clearTimeout(timer);
      stop();
      resolve(value);
    };
    const timer = setTimeout(() => end(null), WAIT_MS);
    const look = () => {
      const now = store.read();
      if (has(now)) end(now.value);
      else if (now.missing === 'unread') end(null);
    };
    stop = store.watch(look);
    look();
  });
}

/** The open wallet says it, if it can. Our own reader of the network knows it for the wallets that can't. */
async function contractAt(chainId: number, address: string): Promise<boolean | null> {
  const { connected, chainId: on } = walletNow.read();
  if (connected && on === chainId) {
    const code = await connected.provider.request({ method: 'eth_getCode', params: [address, 'latest'] }).catch(() => null);
    if (typeof code === 'string' && /^0x[0-9a-fA-F]*$/.test(code)) return isContractCode(code);
  }
  const now = await api.read().call(INDEXER_EXPLORER_ADDRESS_SUMMARY, { chainId, address });
  return now.ok && now.data.kind !== null ? now.data.kind === 'contract' : null;
}
async function passedOn(address: string, chainId: number): Promise<readonly Passed[] | null> {
  const now = await createExplorerApi(api.read()).addressTxs(chainId, address);
  if (!now.ok || now.data.asOfHeight === null) return null;
  return now.data.rows.flatMap((row) => {
    if (row.status !== 'success') return [];
    const one = (to: string | null, token: string | null, amount: string): Passed[] =>
      to === null ? [] : [{ hash: row.hash.toLowerCase(), to: to.toLowerCase(), token, units: BigInt(amount), at: row.timestamp * 1000 }];
    return [
      ...row.transfers.flatMap((each) => (each.direction === 'out' ? one(each.to, each.token.address.toLowerCase(), each.amount) : [])),
      ...row.native.flatMap((each) => (each.direction === 'out' ? one(each.to, null, each.amount) : [])),
    ];
  });
}

export interface SendingJoins {
  readonly acting: () => Acting;
  readonly status: () => VenueUp | null;
  /** Reads what a screen rests on for as long as somebody keeps asking for it. */
  readonly whileAsked: <T>(store: { read(): T; watch(onChange: () => void): () => void }) => () => T;
}

const atWork = (() => {
  let id: string | null = null;
  const watchers = new Set<() => void>();
  return {
    read: () => id,
    watch: (onChange: () => void) => (watchers.add(onChange), () => void watchers.delete(onChange)),
    set(next: string | null) {
      id = next;
      watchers.forEach((one) => one());
    },
  };
})();

/** The moves this browser wrote down, the open ones first. Those the exchange lists too are told with what it says. */
const rows: Live<readonly Row[]> = live(account.whose, (get): Answer<readonly Row[]> => {
  const [own, elsewhere, { address }] = [get(its), paidElsewhere(get), get(owner)];
  if (own === null) return { missing: 'unread', why: UNKEPT.why };
  if (own.length === 0) return { value: [], at: Date.now() };
  const [out, into] = [account.withdrawals(get), account.deposits(get)];
  const outOf = ({ nonce }: Entry) => (has(out) && nonce !== null ? out.value.find((each) => each.nonce === nonce) : undefined);
  // One from before a move named its account: where the exchange tells its accounts apart and this one's list lacks it, another account paid it out.
  const apart = address !== null && get(account.standing(address)) !== null && has(out);
  const now = own.filter(
    (one) => !(apart && one.kind === 'withdraw' && one.account === null && one.is === 'left' && one.nonce !== null && !outOf(one)),
  );
  const came = now.some((one) => one.kind === 'deposit' && one.tx !== null) ? account.arrivals(get) : LOADING;
  const paidIn = (one: Entry) => {
    const seen = depositIn(one.tx, into, came);
    // until it is known what another account of theirs received, nobody can say that one which no list has is still on its way
    return elsewhere === null && one.tx !== null && seen.in === undefined ? { ...seen, unread: true } : seen;
  };
  const [called, busy, fly] = [names(get), get(atWork), get(flying)];
  const flies = 'value' in fly ? fly.value : [];
  const value = now.map((one) =>
    rowOf(
      one,
      {
        out: outOf(one),
        ...(one.kind === 'deposit' ? paidIn(one) : {}),
        flying: one.to === null && isFlying((one.kind === 'withdraw' ? one.nonce : one.tx) ?? '', flies),
      },
      Date.now(),
      one.to === null ? null : called.get(one.to.toLowerCase()),
      one.id === busy,
    ),
  );
  value.sort(
    ({ move: a }, { move: b }) =>
      Number(a.endedAt !== null) - Number(b.endedAt !== null) || compare(BigInt(b.startedAt), BigInt(a.startedAt)),
  );
  return { value, at: Date.now() };
});

export function joinSending({ acting, status, whileAsked }: SendingJoins) {
  const priced = whileAsked(
    derive((get) => {
      const now = get(quotes);
      return 'value' in now ? now.value : {};
    }),
  );
  let inst: ReturnType<typeof createSending> | null = null;
  let pending: Promise<ReturnType<typeof createSending>> | null = null;
  let started = false;
  let stopReal: (() => void) | null = null;
  const ensure = (): Promise<ReturnType<typeof createSending>> => {
    if (inst) return Promise.resolve(inst);
    return (pending ??= loadSendMod().then((mod) => {
      inst = mod.createSending({
        api: () => api.read(),
        acting,
        status,
        summary: (...asked) => venueApi(api.read()).accountSummary(...asked),
        positions: (...asked) => venueApi(api.read()).positions(...asked),
        account: () => createVenueAccountApi(api.read()),
        allowed: (address, action) => createVenueWalletApi(api.read()).authorize(address, action),
        confirm: confirmWithStepUp,
        node: nodeFor,
        elsewhere: (address, chainId) => isElsewhere((one) => one.read(), address, chainId),
        pay,
        hides,
        purses: pursesNow,
        known: async () => (await soon(people)) ?? { to: [], whole: false },
        contract: contractAt,
        verified: () => soon(level),
        passed: passedOn,
        till: async (kept) => {
          const now = await askTill();
          if (!now.ok) return refusedAs(now);
          const { address } = owner.read();
          if (now.data === null || address === null) return NO_TILL;
          return tillFacts(now.data, kept, soonOf(now.data.into));
        },
        credits: async () => {
          const now = await askTill();
          return now.ok ? (now.data?.credits ?? null) : null;
        },
        glance: {
          out: whileAsked(outNow),
          in: whileAsked(inNow),
          till: whileAsked(tillGlance),
          purses: whileAsked(pursesGlance),
          others: whileAsked(othersGlance),
          verified: whileAsked(
            derive((get) => {
              const now = get(level);
              return has(now) ? now.value : null;
            }),
          ),
          places: whileAsked(
            derive((get) => {
              const now = get(places);
              return 'value' in now ? now.value : null;
            }),
          ),
          price: (coin) => {
            const now = priced();
            return (now[`${coin}-USDC`] ?? now[`${coin}-PERP`])?.mark ?? null;
          },
        },
        moved: reloadAllVenueReads,
        works: atWork.set,
        book: (address) => books(address.toLowerCase()),
      });
      if (started) stopReal = inst.start();
      return inst;
    }));
  };
  const emptyPreview = (draft: MoneyDraft): MoneyPreview => {
    void ensure().catch(() => undefined);
    return {
      problems: [{ field: 'account', words: READING.why, weight: 'stops', reading: true }],
      lands: null,
      fee: null,
      takes: null,
      network: null,
      may: null,
      dangers: [],
      ...('from' in draft ? {} : {}),
    } as MoneyPreview;
  };
  return {
    money: {
      preview: (draft: MoneyDraft): MoneyPreview => (inst ? inst.preview(draft) : emptyPreview(draft)),
      review: (draft: MoneyDraft): Promise<MoneyReviewed | MoneyRefused> => ensure().then((m) => m.review(draft)),
      send: (reviewed: MoneyReviewed): Promise<MoneyOutcome> => ensure().then((m) => m.send(reviewed)),
      reply: (id: string, answer: MoneyReply): Promise<MoneyOutcome> => ensure().then((m) => m.reply(id, answer)),
    },
    rows,
    verified: level,
    coins,
    start() {
      started = true;
      if (inst) stopReal = inst.start();
      else if (hasPendingMoneyMoves()) void ensure().catch(() => undefined);
      return () => {
        started = false;
        stopReal?.();
        stopReal = null;
      };
    },
  };
}
