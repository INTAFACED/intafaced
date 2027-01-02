/** Moving money between trading and the wallet, and to somebody, joined to today's services: the same doors, checks and signatures. */
import { IDENTITY_AUTH_SELF_FREEZE_STATUS } from '@intafaced/contracts/identity-auth-procedures';
import { IDENTITY_KYC_STATUS } from '@intafaced/contracts/identity-kyc-procedures';
import { INDEXER_EXPLORER_ADDRESS_SUMMARY } from '@intafaced/contracts/indexer-procedures';
import { PROTOCOL_PROTECTED_ACCOUNT_STAYS } from '@intafaced/contracts/protocol-protected-account-procedures';
import { isContractCode } from '@intafaced/contracts/wallet-code';
import { openSchema } from '@intafaced/money-contract/schemas';
import { someRead } from '../../../base/known';
import { has, type Answer, derive, type Get, lazyLive, live, LOADING, perKey } from '../../store';
import { compare, dec, sub, ZERO } from '../../../../data/decimal';
import { confirmWithStepUp } from '../../../../features/account/plain';
import { readWallet } from '../../../../features/money/screen/where-it-sits';
import {
  APP_CHAIN_ID,
  createExplorerApi,
  createVenueAccountApi,
  createVenueWalletApi,
  depositCoin,
  doorIn,
  nativeCurrency,
  networkLabel,
} from '../../../../features/protocol/plain';
import { walletHides } from '../../../../features/protocol/wallet/wallet-networks';
import { venueApi, type Acting, type VenueUp } from '../../../../features/trade/plain';
import { reloadAllVenueReads } from '../../../../features/trade/venue/venue-reads';
import type { Dec, Live } from '../../../plug';
import * as account from '../../account';
import { quotes } from '../../market';
import { flying, landed as inPlace, places } from '../../money';
import { protectedMoves } from '../../money/protected';
import { paidElsewhere } from '../../money/copied';
import { listed } from '../../money/lists';
import { names } from '../../money/named';
import { isFlying, peopleOf } from '../../money/moves';
import { isDollar } from '../../money/past';
import { withPlace } from '../../money/place-dollars';
import { namedBySent } from '../../money/over-circle';
import { askTill, depositRoute, spending, till, wallet, walletReads, type WalletChainState } from '../../money/reads';
import { refusedAs, type Refusal } from '../../orders/words';
import { wardSays } from '../../pay/limit-says';
import { answered, api, made, owner, read, userId, venueStatus, walletNow } from '../../services';
import { press } from '../../pay/asked';
import { broughtName, sign } from '../../wallet';
import type { Entry } from './book';
import { books, its, mine } from './own';
import { ownFee } from './own-fee';
import { soonOf, type Soon } from './pace';
import { became, landed, looksFor, next, pay, paysItself, stays } from './pay';
import { readTo, type Known, type Nobodys, type Purse } from './person';
import { depositIn, rowOf, type Row } from './rows';
import { goesThroughUs, handsIn, isHandedIn, isHandedInHome } from './hands-in';
import { createSending, gone, networkOf, outFacts, type Passed, type SendingDeps, type Why } from './send';
import { keeperOf, READING as BEING_READ, type InFacts, type OutFacts, type TillFacts } from './ways';

const READING: Why = { why: BEING_READ };
const why = (one: Answer<unknown>): Why => ('why' in one ? { why: one.why } : READING);
const hides = (chainId: number): boolean => walletHides(walletNow.read().connected?.info.rdns, chainId);
/** Whether the wallet that is open here says itself that it is on another network than that one. */
const isElsewhere = (get: Get, address: string | null, chainId: number): boolean => {
  const now = get(walletNow);
  // where we read it ourselves, switching it would change nothing
  if (address !== null && goesThroughUs(get, address, chainId) !== false) return false;
  return !!now.connected && now.address?.toLowerCase() === address?.toLowerCase() && now.chainId !== null && now.chainId !== chainId;
};
const AWAY = 'Your wallet can’t be read right now.';
const UNKEPT: Why = { why: 'This browser can’t show earlier transfers, so nothing can be sent from here.' };

const outNow = derive((get): OutFacts | Why => {
  const [now, rows, { up }] = [account.summary(get), get(its), get(venueStatus)];
  if (!has(now)) return why(now);
  if (rows === null) return UNKEPT;
  const [cost, list] = [account.terms(now.value.asset)(get), account.withdrawals(get)];
  if (!has(cost)) return why(cost);
  if (!has(list)) return why(list);
  get(walletNow);
  const waits = gone('trading', rows, list.value, Date.now());
  const open = account.heldPositions(get);
  const trades = has(open) && !open.late ? open.value : null;
  const facts = outFacts(now.value, cost.value, { waits, exchange: keeperOf(up) ?? 'The exchange', hides, trades });
  return facts ?? { why: 'The exchange isn’t reporting how much you can withdraw, so withdrawals are unavailable right now.' };
});
const inNow = derive((get): InFacts | Why => {
  const [to, rows, { up }] = [depositRoute(get), get(mine), get(venueStatus)];
  if (!has(to)) return why(to);
  if (rows === null) return UNKEPT;
  const route = to.value;
  if (!route) return { why: 'The exchange isn’t accepting wallet deposits right now.' };
  const [coin, network] = [depositCoin(route), networkOf(route)];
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
  const [{ address }, hands] = [get(owner), get(handsIn)];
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
    may: sub(holds(coin), gone(route, rows, [], Date.now())),
    gas: { coin: gas, has: holds(gas) },
    byUs: !route.circle && address !== null && has(hands) && isHandedInHome(hands.value, address, route),
  };
});

// ---------------------------------------------------------------- Spending

type Told = NonNullable<Extract<ReturnType<typeof till>, { value: unknown }>['value']>;
function tillFacts({ into, leaves }: Told, rows: readonly Entry[], { takes, mined }: Soon): TillFacts {
  const door = doorIn(venueStatus.read().up);
  const may = dec(leaves);
  return {
    coin: into.asset,
    may: may === null ? null : sub(may, gone('spending', rows, [], Date.now())),
    fee: dec(into.fee),
    door: {
      chainId: into.chainId,
      network: door?.chainId === into.chainId ? networkOf(door) : networkLabel(into.chainId).name,
      token: into.token,
      decimals: into.decimals,
      address: into.address,
      blocks: into.blocks,
    },
    takes,
    mined,
  };
}
const NO_TILL: Refusal = { refused: 'next.no_route', words: 'Spending deposits and withdrawals are unavailable right now.' };
const tillGlance = derive((get): TillFacts | Why => {
  if (spending(get) === null) return { why: 'You have no Spending yet.' };
  const [now, rows, { address }] = [till(get), get(mine), get(owner)];
  if (!has(now)) return why(now);
  if (rows === null) return UNKEPT;
  if (now.value === null) return { why: NO_TILL.words };
  if (address === null) return { why: 'Open your wallet first to sign.' };
  get(venueStatus);
  return tillFacts(now.value, rows, soonOf(now.value.into, get));
});

// ---------------------------------------------------------------- to somebody

type Token = Omit<Purse, 'has'>;
/** The coins that are known by their contract: each network's own, what the exchange takes in, and what it pays out. */
function tokensOf({ up }: { up: Pick<VenueUp, 'chainId' | 'deposit' | 'circleDeposit' | 'withdrawalNetworks'> | null }): Token[] {
  const route = doorIn(up);
  const dollar = route ? depositCoin(route) : 'USDC';
  return [...new Set([up?.chainId ?? APP_CHAIN_ID, APP_CHAIN_ID])].flatMap((chainId): Token[] => {
    const own = nativeCurrency(chainId);
    const base = { chainId, network: route?.chainId === chainId ? networkOf(route) : networkLabel(chainId).name };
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
/** What the exchange says of itself, and the dollars of the network where protected accounts stand. */
const knownAt = (get: Get): { up: VenueUp | null } => {
  const { up } = get(venueStatus);
  return { up: up && withPlace(get, up) };
};
const coins = derive((get): readonly string[] => [...new Set(tokensOf(knownAt(get)).map((one) => one.coin))]);
/**
 * The addresses nobody has a key for, by the one list our services refuse by. It is big and only somebody who sends needs it, so it loads when it is asked for.
 * Ours stand where the dollars of a network put them, so it is asked about each dollar that is known here.
 */
const listOfNobodys = () => import('@intafaced/personal-pay-vault/nobodys');
const nobodysFor = ({ isNobodys }: Awaited<ReturnType<typeof listOfNobodys>>, get: Get): Nobodys => {
  const tokens = tokensOf(knownAt(get)).flatMap(({ token }) => (token === null ? [] : [token as `0x${string}`]));
  return (address) => tokens.some((token) => isNobodys(address, { token }));
};
const nobodys = lazyLive<Nobodys>(async () => {
  const list = await listOfNobodys();
  return live(
    () => 'nobodys',
    (get) => ({ value: nobodysFor(list, get), at: Date.now() }),
  );
});
const nobodysNow = (get: Get): Nobodys | null => {
  const now = get(nobodys);
  return 'value' in now ? now.value : null;
};
/** Why nothing can go to an address, before anybody says how much. Null: nothing speaks against it. */
const refusesTo = live(account.whose, (get): Answer<(to: string) => string | null> => {
  const [list, { address }] = [nobodysNow(get), get(owner)];
  const why = (text: string): string | null => {
    const to = readTo(text, address, list);
    return 'words' in to ? to.words : null;
  };
  return { value: why, at: Date.now() };
});
/** What the networks say of those coins this second. A network that nobody here can read leaves its coins unread. */
async function pursesNow(address: string): Promise<readonly Purse[] | Refusal> {
  const tokens = tokensOf(knownAt((one) => one.read()));
  const rows = await Promise.all(
    [...new Set(tokens.map((one) => one.chainId))].map(async (chainId): Promise<Purse[]> => {
      const here = tokens.filter((one) => one.chainId === chainId);
      const node = looksFor(address, chainId);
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
  up: Pick<VenueUp, 'chainId' | 'deposit' | 'circleDeposit' | 'withdrawalNetworks'> | null,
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
  if (address === null) return { why: 'Open your wallet first to sign.' };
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
const freezeOf = perKey((user) =>
  read(
    `next-frozen:${user}`,
    async (signal) => {
      const now = await api.read().call(IDENTITY_AUTH_SELF_FREEZE_STATUS, undefined, { signal });
      return now.ok ? { ok: true as const, data: { value: now.data.frozen, asOf: new Date().toISOString() } } : now;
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

/** The network's own coin, other dollars and what goes into Spending are stopped by "off" and never by the limit, which counts the app's own dollars. */
async function limitNow(of: Parameters<SendingDeps['limit']>[0], much: Dec): Promise<string | null> {
  const now = await api.read().scopedRest('money', '/v1/open', openSchema);
  if (!now.ok) return null;
  const counts = of === 'trading' || (of !== 'to spending' && of.token !== null && of.chainId === APP_CHAIN_ID);
  return wardSays(now.data.ward, counts ? much : null);
}

export interface SendingJoins {
  readonly payday?: import('../../../plug/payday.ts').PaydayGuard;
  readonly feels?: NonNullable<SendingDeps['glance']['feels']>;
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
  const paid = now.filter((one) => one.kind === 'deposit' && one.tx !== null);
  const over = paid.flatMap((one) =>
    one.until === null ? [] : [{ hash: one.tx!, amount: one.amount, at: one.sentAt ?? one.at, fee: one.fee }],
  );
  const all = paid.length > 0 ? account.arrivals(get) : LOADING;
  const came = has(all) ? { ...all, value: namedBySent(all.value, over) } : all;
  const paidIn = (one: Entry) => {
    const seen = depositIn(one.tx, into, came);
    // until it is known what another account of theirs received, nobody can say that one which no list has is still on its way
    return elsewhere === null && one.tx !== null && seen.in === undefined ? { ...seen, unread: true } : seen;
  };
  const [called, busy, flies, lies] = [names(get), get(atWork), [...someRead(get(flying))], [...someRead(get(inPlace))]];
  const { at: safe } = get(protectedMoves);
  const value = now.map((one) => {
    const behind = one.kind === 'send' && one.to !== null && safe.includes(one.to.toLowerCase());
    const number = (one.kind === 'withdraw' ? one.nonce : one.kind === 'payout' ? one.key : one.tx) ?? '';
    return rowOf(
      one,
      {
        out: outOf(one),
        ...(one.kind === 'deposit' ? paidIn(one) : {}),
        behind,
        flying: (one.to === null || behind) && isFlying(number, flies),
        landed: one.to === null && isFlying(number, lies),
      },
      Date.now(),
      one.to === null ? null : called.get(one.to.toLowerCase()),
      one.id === busy,
    );
  });
  value.sort(
    ({ move: a }, { move: b }) =>
      Number(a.endedAt !== null) - Number(b.endedAt !== null) || compare(BigInt(b.startedAt), BigInt(a.startedAt)),
  );
  return { value, at: Date.now() };
});

export function joinSending({ payday, feels, acting, status, whileAsked }: SendingJoins) {
  const priced = whileAsked(
    derive((get) => {
      const now = get(quotes);
      return 'value' in now ? now.value : {};
    }),
  );
  const handedIn = whileAsked(
    derive((get) => {
      const now = get(handsIn);
      return has(now) ? now.value : null;
    }),
  );
  const feeNow = (
    (kept) => (address: string, chainId: number, to: string) =>
      kept(`${address} ${chainId} ${to}`)
  )(
    perKey((key) => {
      const [address = '', chain = '', to = ''] = key.split(' ');
      return whileAsked(derive((get) => answered(get(ownFee(address, Number(chain), to)))));
    }),
  );
  const { start, preview, review, send, reply } = createSending({
    ...(payday ? { payday } : {}),
    api: () => api.read(),
    acting,
    status,
    summary: async (...asked) => {
      const now = await venueApi(api.read()).accountSummary(...asked);
      return now.ok
        ? { ...now, data: { ...now.data, value: account.keptSaid(now.data.value, () => account.covers((one) => one.read()).by) } }
        : now;
    },
    positions: (...asked) => venueApi(api.read()).positions(...asked),
    account: () => createVenueAccountApi(api.read()),
    allowed: (address, action) => createVenueWalletApi(api.read()).authorize(address, action),
    confirm: confirmWithStepUp,
    node: looksFor,
    onlyByUs: (address, chainId) => goesThroughUs((one) => one.read(), address, chainId) !== false,
    elsewhere: (address, chainId) => isElsewhere((one) => one.read(), address, chainId),
    pay,
    sign,
    press: (work) =>
      press({ userId, address: derive((get) => get(owner).address), brought: derive(broughtName) }, ({ left }) => work(left)),
    byUs: {
      takes: async (address, coin) => isHandedIn(await soon(handsIn), address, coin),
      load: () =>
        import('./by-us').then(
          ({ byUs, handsIn: rows }) => rows(byUs({ api: () => api.read(), sign })),
          () => null,
        ),
    },
    next,
    became,
    landed,
    stays,
    ours: paysItself,
    hides,
    purses: pursesNow,
    known: async () => (await soon(people)) ?? { to: [], whole: false },
    contract: contractAt,
    verified: () => soon(level),
    nobodys: () =>
      listOfNobodys().then(
        (list) => nobodysFor(list, (one) => one.read()),
        () => null,
      ),
    frozen: async () => {
      const now = await api.read().call(IDENTITY_AUTH_SELF_FREEZE_STATUS, undefined);
      return now.ok ? now.data.frozen : null;
    },
    limit: limitNow,
    staysTheirs: async (chainId, address) => {
      const now = await api.read().call(PROTOCOL_PROTECTED_ACCOUNT_STAYS, { chainId, account: address });
      return now.ok && now.data.stays;
    },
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
      ...(feels ? { feels } : {}),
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
      frozen: whileAsked(
        derive((get) => {
          const user = get(userId);
          const now = user === null ? null : answered(get(freezeOf(user)));
          return now && has(now) ? now.value : null;
        }),
      ),
      nobodys: whileAsked(derive(nobodysNow)),
      byUs: (address, coin) => isHandedIn(handedIn(), address, coin),
      ownFee: (address, chainId, to) => {
        const now = feeNow(address, chainId, to)();
        return has(now) ? now.value : now.missing === 'loading' ? undefined : null;
      },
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
  // The current account's rows omit deposits for an account that was set aside. Only look up a receipt by its original id, for this wallet.
  function otherDeposit(get: Get, id: string) {
    const one = get(mine)?.find((entry) => entry.id === id && entry.kind === 'deposit');
    return one && one.sentAt !== null ? { tx: one.tx } : null;
  }
  return { money: { preview, review, send, reply, refusesTo }, rows, otherDeposit, verified: level, coins, start };
}
