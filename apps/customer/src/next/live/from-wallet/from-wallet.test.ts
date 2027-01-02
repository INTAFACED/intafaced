// @vitest-environment happy-dom
/** Orders from somebody's own wallet: nobody signs something else than they read, nothing goes out twice whatever becomes of an answer, and what waits is told as it is. */
import { timeWords } from '../../base/locale';
import {
  begunSchema,
  type BegunView,
  type CowOrderWire,
  EXAMPLES,
  ONCHAIN_DESK_PROCEDURES,
  type DeskView,
  type OrderView,
  type PlanView,
  type Step,
  type WalletView,
} from '@intafaced/onchain-desk-contract';
import {
  accountCall,
  allowanceCall,
  approve as approveCall,
  balanceCheck,
  cancellationToSign,
  invalidateCall,
  encodeRepeat,
  encodeStop,
  fundingCall,
  homeCall,
  homeStep,
  orderAppData,
  orderOf,
  orderToSign,
  orderUid,
  planAppData,
  planId,
  proofToSign,
  removeCall,
  revokeCall,
  scheduleId,
  startCalls,
  throughAccount,
  transferCall,
  wayHome,
  wayHomeOf,
  type Call as Call_,
} from '@intafaced/onchain-desk-contract/signed';
import { formatUnits, parseUnits } from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { madePlan, madeWallet } from '@intafaced/onchain-desk-contract/sample';
import type { ApiResult } from '../../../shared/api';
import { payWords } from '../../../features/protocol/embedded-wallet/owner-words';
import { LOST as NOT_SAID } from '../../../features/protocol/embedded-wallet/nothing-sent';
import { asksOver } from '../../../features/protocol/embedded-wallet/what-became.testkit';
import type { SignResult } from '../../../features/protocol/plain';
import type { Known, Live, Plug } from '../../plug';
import type { WalletAsk, WalletReviewed } from '../../plug/from-wallet';
import { walletHas, walletSells } from '../../ui/columns/can';
import { cell } from '../cell';
import { alone, type Locks } from '../moves/sending/alone';
import type { Paid } from '../moves/sending/send';
import { keeper } from '../kept';
import { storySeeds } from '../../../../../../tooling/vitest/seeds.mjs';
import { sweep } from '../left-behind';
import { leaveAsked } from '../pay/asked';
import { watchPayLinks } from '../pay/link';
import type { Reading } from '../services';
import { derive, type Store } from '../store';
import { createFromWallet, type FromWalletDeps, type Going } from './index';
import { itemsOf, networkOf, permitsOf, tradesOf } from './items';
import { ofUnits, unitsOf } from './steps';

/**
 * A stand-in whose round can be forgotten. Vitest keeps every one it ever made until the file ends, with all that its work can reach: a night's 8,000
 * rounds filled the 4 GB of their worker, which then died without naming a seed.
 */
const ofRound: (() => void)[] = [];
function standIn<A extends unknown[], R>(work: (...args: A) => Promise<R>) {
  const it = vi.fn<(...args: A) => Promise<R>>().mockImplementation(work);
  // What is still pending when a round is over gets no answer any more.
  ofRound.push(() => void it.mockReset().mockImplementation(NO_ANSWER));
  return it;
}
const NO_ANSWER = (): Promise<never> => new Promise(() => undefined);

const { desk, quote } = EXAMPLES,
  WALLET = EXAMPLES.wallet.empty.wallet,
  ME = WALLET.toLowerCase(),
  [USDC, WETH] = [desk.tokens[0]!.address, desk.tokens[1]!.address],
  SIG = `0x${'11'.repeat(65)}`,
  LOST = { ok: false, reason: 'uncertain', message: '' } as const,
  hex = (n: bigint, bytes = 32): string => n.toString(16).padStart(bytes * 2, '0');
const isAt = (one: string, other: string): boolean => one.toLowerCase() === other.toLowerCase();
const partial = <T>(some: Partial<T>): T => some as T;
const known = <T>(k: Known<T>): T => {
  if (!('value' in k)) throw new Error(`not known: ${JSON.stringify(k)}`);
  return k.value;
};
const box = <T>(first: T): Store<T> & { set(x: T): void } => {
  const c = cell<{ v: T }>({ is: 'known', value: { v: first }, at: 0 });
  return { ...derive((get) => known(get(c)).v), set: (v) => c.set({ is: 'known', value: { v }, at: Date.now() }) };
};
const keptOf = <T>(first: T): Live<T> & { set(value: T): boolean; look(): void } => {
  const c = cell<T>({ is: 'known', value: first, at: 0 });
  const set = (value: T) => (c.set({ is: 'known', value, at: Date.now() }), true);
  return { read: c.read, watch: c.watch, set, look: () => undefined };
};
const NOT_YET = `0x${hex(0n)}`,
  IS_THERE = `0x${hex(1n)}`;
type Address = `0x${string}`;
/** The network's block of that height. `branch`: another one that stood in its place. */
const blockOf = (height: number, branch = 0) => ({
  number: `0x${height.toString(16)}`,
  hash: `0x${hex(BigInt(height) + BigInt(branch) * 2n ** 64n)}`,
  parentHash: `0x${hex(BigInt(height - 1) + BigInt(branch) * 2n ** 64n)}`,
});
const upTo = (height: number, branch = 0): Pick<WalletView, 'countedTo' | 'countedHash'> => ({
  countedTo: height,
  countedHash: blockOf(height, branch).hash,
});
/** Under which the network knows this order. */
const ruleOf = ({ params }: PlanView) => ({ handler: params!.handler as Address, salt: params!.salt as Address });
/** A permission as the service drafts it: it goes out only while the earlier one is there. */
const approve = (token: string, spender: string, units: bigint): Step => ({
  label: 'TEST permission',
  to: token,
  data: approveCall(token as Address, spender as Address, units).callData,
  value: '0',
  onlyIf: { to: token, data: allowance(token, spender), result: NOT_YET },
});
const allowance = (token: string, spender: string): string =>
  allowanceCall(token as Address, { owner: ME as Address, spender: spender as Address }).callData;
const { poller, vaultRelayer } = desk.contracts,
  ACCOUNT = EXAMPLES.wallet.empty.account.toLowerCase() as Address,
  THEIRS: Address = `0x${'9'.repeat(40)}`,
  SALT: Address = `0x${'77'.repeat(32)}`;
/** What the other orders in this wallet need of one coin. A new permission is on top of that. */
const besides = (view: WalletView | null, token: unknown) => {
  const b = view?.balances.find((x) => isAt(x.token, String(token))),
    of = (text = '0') => parseUnits(text, isAt(USDC, String(token)) ? 6 : 18);
  return {
    orders: of(b?.neededForOrders),
    plans: of(b?.neededForPlans),
    account: of(b?.accountApproval === 'shared' ? b.allowedFromAccount : b?.neededFromAccount),
  };
};
/** By the number of each order that was drafted: the rule that has to stand in the transaction for the network to know it. */
const inIt = new Map<string, string>();
/** What the service answers to an honest draft of a repeated order or a stop. `change`: one thing in the rule itself that nobody typed. */
function planOf(
  body: Record<string, unknown>,
  change: { rule?: object; calls?: readonly Call_[]; salt?: Address; view?: WalletView | null } = {},
) {
  const [seconds, stops] = [Math.floor(Date.now() / 1000), body['trigger'] !== undefined],
    token = body['sellToken'] as Address,
    handler = desk.contracts[stops ? 'stopOrder' : 'repeatOrder'] as Address,
    salt = change.salt ?? SALT,
    schedule = scheduleId({ funder: ME as Address, handler, account: ACCOUNT, salt }),
    both = {
      sellToken: token,
      buyToken: body['buyToken'] as Address,
      receiver: ME as Address,
      appData: planAppData(desk.fee, fundingCall(schedule)).hash,
    },
    parts = body['parts'] as number,
    units = stops ? unitsOf(body['sellAmount'] as string, 18)! : unitsOf(body['sellPerPart'] as string, 6)! * BigInt(parts),
    least = stops ? '1746' : '0.0125',
    endsAt = stops
      ? seconds + (body['validForSeconds'] as number)
      : seconds + (parts - 1) * (body['everySeconds'] as number) + (body['openForSeconds'] as number) - 1,
    staticInput = stops
      ? encodeStop({
          ...both,
          sellAmount: units,
          leastAmount: unitsOf(least, 6)!,
          trigger: 1_800n * 10n ** 18n,
          validTo: endsAt,
          ...change.rule,
        })
      : encodeRepeat({
          ...both,
          sellPerPart: units / BigInt(parts),
          leastPerPart: unitsOf(least, 18)!,
          parts,
          firstAt: seconds,
          every: body['everySeconds'] as number,
          openFor: body['openForSeconds'] as number,
          toleranceBps: body['toleranceBps'] as number,
          ...change.rule,
        }),
    params = { handler, salt, staticInput },
    others = besides(change.view ?? null, token),
    calls = [
      ...startCalls({
        params,
        epoch: 0n,
        wallet: ME as Address,
        account: ACCOUNT,
        sellToken: token,
        // One without a limit was given by another app, and stays.
        allow: others.account >= 1n << 255n ? null : others.account + units,
      }),
      ...(change.calls ?? []),
    ];
  inIt.set(planId(params).slice(2), staticInput.slice(2).toLowerCase());
  return {
    planId: planId(params),
    terms: stops
      ? { ...EXAMPLES.before.stop, endsAt }
      : {
          ...EXAMPLES.before.weekly,
          sells: ofUnits(units, 6),
          atLeast: ofUnits(unitsOf(least, 18)! * BigInt(parts), 18),
          endsAt,
        },
    ...(stops ? {} : { leastPerPart: least, firstAt: seconds }),
    steps: [
      approve(token, poller, others.plans + units),
      {
        label: 'TEST place it',
        to: desk.contracts.accounts,
        data: throughAccount(calls),
        value: '0' as const,
        onlyIf: { to: token, data: allowance(token, poller), result: `0x${hex(others.plans + units)}` },
      },
    ],
  };
}
/** What the service answers to an honest draft. `change`: one thing in the order that nobody typed, with a number that fits it. */
function draftOf(body: Record<string, unknown>, change: Partial<CowOrderWire> = {}, view: WalletView | null = null) {
  const [from, to] = body['sellToken'] === USDC ? [6, 18] : [18, 6],
    validTo = Math.floor(Date.now() / 1000) + (body['validForSeconds'] as number),
    units = unitsOf(body['sellAmount'] as string, from)!,
    order: CowOrderWire = {
      ...orderOf({
        sellToken: body['sellToken'] as Address,
        buyToken: body['buyToken'] as Address,
        wallet: ME as Address,
        sellUnits: units,
        buyUnits: unitsOf(body['atLeast'] as string, to)!,
        validTo,
        appData: orderAppData(desk.fee).hash,
      }),
      ...change,
    };
  return {
    uid: orderUid(order, ME as Address),
    terms: {
      ...EXAMPLES.before.swap,
      sellToken: body['sellToken'],
      buyToken: body['buyToken'],
      sells: body['sellAmount'],
      atLeast: body['atLeast'],
      endsAt: validTo,
    } as Record<string, unknown>,
    order,
    typedData: orderToSign(order),
    steps: [approve(body['sellToken'] as string, vaultRelayer, besides(view, body['sellToken']).orders + units)],
  };
}
/** Whether the service would read what is sent, by its own record of that call. It refuses an empty `{}` where a call takes nothing. */
const taken = (path: string, body: unknown): boolean =>
  ONCHAIN_DESK_PROCEDURES.some(
    (one) =>
      one.transport === 'http' &&
      one.method === 'POST' &&
      new RegExp(`^${one.path.replace(/:\w+/g, '[^/]+')}$`).test(path) &&
      one.input.safeParse(body).success,
  );
type Call = { method: string; path: string; body: Record<string, unknown> };
/** May also let the tab sleep right there. */
type Each = () => void | Promise<void>;
/** A transaction gets into a block. The same one can again. */
const enters = (there: Set<string>, tx: { to: string; data: string }): void => {
  there.delete(`${tx.to} ${tx.data}`);
  there.add(`${tx.to} ${tx.data}`);
};
/** The service, the network and the wallet, each of which can lose an answer. */
function stand(
  {
    answer = () => null,
    goings = keptOf<readonly Going[]>([]),
    halts = keptOf<Readonly<Record<string, string>>>({}),
    view = EXAMPLES.wallet.empty,
    desk: named = desk,
    opens = 0,
    quiet = false,
    sends = true,
    user = box<string | null>('sam'),
    brought = null,
    reach,
    silent,
    deaf = false,
    read: real,
    each = () => undefined,
    again = () => undefined,
    alone = async (_wallet, work) => ({ done: await work() }),
    told = { begun: new Map(), away: new Set() },
    account = ACCOUNT,
    ofAccount = 0n,
    placed: known_,
    knows,
    gives,
    ours,
  }: {
    /** What our service says of a transaction, where it is the wallet that INTAFACED made. Left out: they brought it. */
    ours?: Parameters<typeof asksOver>[1];
    /** The highest block that the wallet's own node has, where that isn't the newest one that it names. */
    knows?: () => number;
    /** The number that our service gives back to the wallet it made, because what has it may never get there. */
    gives?: number;
    answer?: (call: Call, nth: number) => ApiResult<unknown> | null;
    goings?: ReturnType<typeof keptOf<readonly Going[]>>;
    halts?: FromWalletDeps['halts'];
    view?: WalletView;
    desk?: DeskView;
    /** So often nobody answers for the network yet, because the wallet is takes longer than usual. */
    opens?: number;
    /** It is the wallet that INTAFACED made, and changes its network without a window. */
    quiet?: boolean;
    /** The wallet sends transactions, and doesn't only sign. */
    sends?: boolean;
    user?: ReturnType<typeof box<string | null>>;
    /** The name of the wallet, where they brought it: going back takes a press back there. */
    brought?: string | null;
    /** What comes of asking the wallet to go to that network. */
    reach?: FromWalletDeps['reach'];
    /** One question that the network leaves without an answer, so often. */
    silent?: { method: string; times: number };
    /** The network answers nothing before the wallet was asked to go there, as with the wallet we made after a page has just been opened. */
    deaf?: boolean;
    /** The app's own way to read, for what is asked about one order. */
    read?: FromWalletDeps['read'];
    /** Told before each thing that the page asks of the service, the network or the wallet, and before each wait. */
    each?: Each;
    again?: FromWalletDeps['again'];
    /** One for all tabs of a browser. */
    alone?: FromWalletDeps['alone'];
    /** What the service was told of orders that were begun, by all browsers of this person. */
    told?: { begun: Map<string, BegunView>; away: Set<string> };
    /** The order account that the network names for this wallet. */
    account?: Address;
    /** What CoW may take out of that account. */
    ofAccount?: bigint;
    /** The orders that the network has for that account. Null: it doesn't say. Left out: what went out here. */
    placed?: readonly string[] | null;
  } = {},
  /**
   * `waiting`: transactions that are in no block yet. `block`: the newest one. `young`: so many of the last blocks, with one transaction each, can still be
   * taken back. `down`: the network turned the last one down.
   */
  chain: {
    nonce: number;
    there: Set<string>;
    gas: bigint | null;
    waiting?: number;
    block?: number;
    lost?: boolean;
    young?: number;
    down?: boolean;
  } = {
    nonce: 5,
    there: new Set(),
    gas: 10n ** 18n,
  },
) {
  const calls: Call[] = [],
    address = box<string | null>(ME),
    mine = box<WalletView | null>(view),
    /** What isn't there didn't answer, instead of being on its way. */ away = box(false),
    linked = box(EXAMPLES.linked.one as { wallets: { wallet: string; provenAt: string }[] }),
    sign = standIn(async (_what: unknown): Promise<SignResult> => (await each(), { status: 'signed', signature: SIG })),
    runs = box(true),
    one = box<ApiResult<{ order: OrderView | null }> | null>(null);
  const goesIn = (data: string, to: string): void => void (enters(chain.there, { to, data }), (chain.nonce += 1));
  const pay = standIn(async (sent: { to: string; data: string }, _owner: string, _count: number): Promise<Paid> => {
    await each();
    goesIn(sent.data, sent.to);
    return { is: 'sent', hash: `0x${'ab'.repeat(32)}` };
  });
  const newest = (): string => `0x${(chain.block ?? 0x1a0).toString(16)}`;
  const node = async (method: string, params: unknown[]): Promise<unknown> => {
    await each();
    if (deaf && went === 0) return null;
    if (silent?.method === method && quietly < silent.times) return ((quietly += 1), null);
    if (method === 'eth_chainId') return `0x${(84_532).toString(16)}`;
    if (method === 'eth_getBalance') return chain.gas === null ? null : `0x${chain.gas.toString(16)}`;
    if (method === 'eth_estimateGas') return '0xc350';
    if (method === 'eth_gasPrice') return '0x3b9aca00';
    if (method === 'eth_getTransactionCount')
      return `0x${(chain.nonce + (params[1] === 'pending' ? (chain.waiting ?? 0) : params[1] === 'finalized' ? -(chain.young ?? 0) : 0)).toString(16)}`;
    if (method === 'eth_getBlockByNumber' && params[0] === 'finalized') return blockOf(Number(newest()) - (chain.young ?? 0));
    if (method === 'eth_getBlockByNumber' && params[0] !== 'latest' && Number(params[0]) > (knows?.() ?? Number(newest()))) return null;
    if (method === 'eth_getBlockByNumber') return blockOf(params[0] === 'latest' ? Number(newest()) : Number(params[0]));
    if (method === 'eth_getTransactionReceipt')
      return chain.waiting || chain.lost
        ? null
        : { status: chain.down ? '0x0' : '0x1', transactionHash: params[0], blockNumber: newest(), logs: [] };
    // Whoever is asked for one that no block and no queue has says so with nothing.
    if (method === 'eth_getTransactionByHash') return chain.lost ? null : { hash: params[0] };
    if (method === 'eth_call') {
      const [to, data] = [(params[0] as { to: string }).to.toLowerCase(), (params[0] as { data: string }).data.toLowerCase()],
        // An address is the same one however its letters are written.
        there = [...chain.there].map((x) => x.toLowerCase());
      if (isAt(desk.contracts.composable, to)) {
        if (known_ !== undefined) return known_ && (known_.some((id) => data.endsWith(id.slice(2).toLowerCase())) ? IS_THERE : NOT_YET);
        const rule = inIt.get(data.slice(-64));
        return there.some((x) => isAt(desk.contracts.accounts, x.slice(0, 42)) && rule !== undefined && x.includes(rule))
          ? IS_THERE
          : NOT_YET;
      }
      if (data === accountCall(ME as Address).callData.toLowerCase()) return `0x${account.slice(2).padStart(64, '0')}`;
      if (data.includes(`dd62ed3e${account.slice(2).padStart(64, '0')}`)) return `0x${hex(ofAccount)}`;
      const last = there
        .filter((x) => x.startsWith(to) && data === allowance(to, `0x${x.split(' ')[1]?.slice(34, 74)}`))
        .at(-1)
        ?.split(' ')[1];
      return last === undefined ? NOT_YET : `0x${last.slice(74)}`;
    }
    return null;
  };
  /** Whether a transaction that places it got into a block. */
  const isIn = (id: string): boolean => {
    const rule = inIt.get(id.slice(2).toLowerCase());
    return (
      rule !== undefined && [...chain.there].some((x) => isAt(desk.contracts.accounts, x.slice(0, 42)) && x.toLowerCase().includes(rule))
    );
  };
  const says = (code: string): ApiResult<unknown> => ({
    ok: false,
    reason: 'error',
    status: 409,
    message: '',
    code: `onchain_desk.${code}`,
  });
  /** What the page reads of the wallet, with what was begun and is nowhere else. */
  const listed = (): WalletView | null => {
    const v = mine.read();
    if (!v || !told.begun.size) return v;
    const begun = [...told.begun.values()].map((b) => ({ ...b, placed: isIn(b.id) }));
    return { ...v, begun: begun.filter((b) => !b.placed || !v.plans.length) };
  };
  const usual = ({ path, body }: Call): ApiResult<unknown> => {
    if (path === '/v1/quotes') return { ok: true, data: { ...quote, sellAmount: body['sellAmount'] } };
    if (path === '/v1/orders/draft') return { ok: true, data: draftOf(body, {}, mine.read()) };
    if (path === '/v1/plans/repeat' || path === '/v1/plans/stop') return { ok: true, data: planOf(body, { view: mine.read() }) };
    if (path === '/v1/orders') return { ok: true, data: EXAMPLES.orders.limit };
    if (path === `/v1/wallets/${ME}/begun`) {
      const id = String(body['id']),
        is = told.begun.get(id),
        old = is || body['instead'] === undefined ? null : String(body['instead']),
        was = old === null ? undefined : told.begun.get(old),
        before = is?.before ?? (old === null ? [] : [...(was?.before ?? []), old]);
      if (told.away.has(id)) return says('put_away');
      if ([...before, ...(body['opens'] ? [id] : [])].some(isIn)) return says('order_is_there');
      if (old !== null) {
        if (!was) return says('put_away');
        if (was.open) return says('open_elsewhere');
        told.begun.delete(old);
        told.away.add(old);
      }
      const open = (is?.open ?? false) || body['opens'] === true;
      told.begun.set(id, {
        ...begunSchema.omit({ beganAt: true, placed: true }).parse({ ...body, before, open }),
        beganAt: 1_800_000_000,
        placed: false,
      });
      return { ok: true, data: { kept: true } };
    }
    if (path.endsWith('/away')) {
      const id = path.split('/').at(-2)!,
        v = mine.read();
      if ([...(v?.orders ?? []).map((o) => o.uid), ...(v?.plans ?? []).map((p) => p.id)].includes(id)) return says('order_is_there');
      const mayStillCome = told.begun.get(id)?.open ?? false;
      if (told.begun.delete(id)) told.away.add(id);
      return { ok: true, data: { away: true, mayStillCome } };
    }
    // It has read up to the newest block. A test in which it hasn't says so itself.
    if (path === `/v1/wallets/${ME}`) return { ok: true, data: { ...listed(), ...upTo(Number(newest())) } };
    return { ok: false, reason: 'error', status: 404, message: '', code: 'onchain_desk.order_not_found' };
  };
  let looks: () => Promise<unknown> = async () => undefined,
    asked = 0,
    quietly = 0,
    waited = 0,
    went = 0;
  /** Whoever answers for the wallet once it was asked to go to that network. */
  let at: Awaited<ReturnType<FromWalletDeps['reach']>> = node;
  const deps: FromWalletDeps = {
    api: () =>
      partial<ReturnType<FromWalletDeps['api']>>({
        scopedRest: async <T>(_module: string, path: string, _schema: unknown, opts: { method?: string; body?: unknown } = {}) => {
          const call = { method: opts.method ?? 'GET', path, body: (opts.body ?? {}) as Record<string, unknown> };
          calls.push(call);
          await each();
          if (call.method === 'POST') expect(taken(path, opts.body), `${path} takes what is sent`).toBe(true);
          return (answer(call, calls.filter((c) => c.path === path).length) ?? usual(call)) as ApiResult<T>;
        },
      }),
    userId: user,
    address,
    brought: box(brought),
    sign,
    node: () => ((asked += 1) > opens ? node : null),
    reach: async (...of) => ((went += 1), (at = reach ? await reach(...of) : node)),
    quiet: () => quiet,
    sends: box(sends),
    pay,
    ...asksOver(() => at, ours),
    ...(gives === undefined ? {} : { next: async () => gives }),
    read: <T>(key: string, ...how: [(signal: AbortSignal) => Promise<ApiResult<T>>, number, number?]) => {
      if (key.startsWith('next-from-wallet-view:')) looks = () => how[0](new AbortController().signal);
      if (real && key.startsWith('next-from-wallet-one:')) return real(key, ...how);
      return derive((get) => {
        const of = get(user);
        if (key.startsWith('next-from-wallet-one:')) {
          const now = get(one);
          return { data: now?.ok ? now.data : null, failure: now && !now.ok ? now : null, at: Date.now() };
        }
        const data =
          key === `next-from-wallet:${of}`
            ? named
            : key === 'next-from-wallet-mine:sam'
              ? get(linked)
              : key === `next-from-wallet-view:sam ${ME}`
                ? (get(mine), listed())
                : null;
        return { data, failure: get(away) && data === null ? { ok: false, reason: 'error', status: 503, message: '' } : null, at: 1 };
      }) as Store<Reading<T>>;
    },
    again,
    goings,
    halts,
    alone,
    runs,
    price: () => '2000',
    wait: async (ms) => ((waited += ms), void (await each())),
  };
  return {
    it: createFromWallet(deps),
    calls,
    user,
    address,
    mine,
    away,
    linked,
    sign,
    pay,
    runs,
    one,
    goings,
    chain,
    went: () => went,
    /** For how long it has waited, in milliseconds. */ waited: () => waited,
    node,
    /** The page reads its list once more. */ reads: () => looks(),
  };
}
const swap = (more: Partial<Extract<WalletAsk, { do: 'now' }>> = {}): WalletAsk => ({
  do: 'now',
  side: 'buy',
  coin: 'ETH',
  give: '500',
  opened: 1,
  ...more,
});
const weekly: WalletAsk = { do: 'repeat', side: 'buy', coin: 'ETH', give: '100', every: 'week', times: 12, opened: 1 };
const dip: WalletAsk = { do: 'at price', side: 'buy', coin: 'ETH', give: '100', price: '1700', days: 30, opened: 1 };
const guard: WalletAsk = { do: 'stop', side: 'sell', coin: 'ETH', give: '1', price: '1800', days: 30, opened: 1 };
const reviewed = async (s: ReturnType<typeof stand>, ask = swap()): Promise<WalletReviewed> => {
  const r = await s.it.review(ask);
  if ('refused' in r) throw new Error(`${r.refused}: ${r.words}`);
  return r;
};
const orders = (s: ReturnType<typeof stand>) => s.calls.filter((c) => c.path === '/v1/orders');
const later = (s: ReturnType<typeof stand>): void =>
  void s.goings.set(known(s.goings.read()).map((g) => ({ ...g, sentAt: g.sentAt === null ? null : g.sentAt - 60_000 })));

// Catches: an order that goes out because of a yes in MetaMask to a question that somebody had gone back from.
describe('somebody goes back while the wallet they brought still asks', () => {
  const theirs = () => stand({ brought: 'MetaMask' }),
    card = (s: ReturnType<typeof stand>) => known(s.it.items.read()),
    /** They go back, and then say yes in the wallet after all. */
    late = ({ sign, pay }: ReturnType<typeof stand>, what: 'sign' | 'pay') => {
      const [signs, pays] = [sign.getMockImplementation()!, pay.getMockImplementation()!];
      if (what === 'sign') sign.mockImplementationOnce(async (...args) => (leaveAsked(), signs(...args)));
      else pay.mockImplementationOnce(async (...args) => (leaveAsked(), pays(...args)));
    };
  it.each([
    ['a swap', swap()],
    ['one at a price', dip],
  ])('%s signed after that is never ordered, costs no permission, and goes once when pressed again', async (_what, ask) => {
    const s = theirs();
    late(s, 'sign');
    expect(await s.it.send(await reviewed(s, ask), [])).toMatchObject({ result: 'refused', code: 'next.left' });
    expect([s.sign.mock.calls.length, s.pay.mock.calls.length, orders(s), card(s)]).toEqual([1, 0, [], []]);
    expect(await s.it.send(await reviewed(s, ask), [])).toMatchObject({ result: 'accepted' });
    expect(orders(s)).toHaveLength(1);
  });
  it('a permission confirmed after that stays, and no order follows it before they go on with it', async () => {
    const s = theirs(),
      r = await reviewed(s, dip);
    late(s, 'pay');
    expect(await s.it.send(r, [])).toMatchObject({ result: 'refused', code: 'next.left', item: r.id });
    expect([s.pay.mock.calls.length, orders(s)]).toEqual([1, []]);
    expect(card(s)).toMatchObject([{ id: r.id, state: 'half way', may: ['go on', 'drop'] }]);
    expect(await s.it.act(r.id, 'go on')).toMatchObject({ ok: true });
    expect([s.pay.mock.calls.length, orders(s).length]).toEqual([1, 1]);
  });
  it('of a weekly buy the transaction that places it is never asked for', async () => {
    const s = theirs();
    late(s, 'pay');
    expect(await s.it.send(await reviewed(s, weekly), [])).toMatchObject({ result: 'refused', code: 'next.left' });
    expect(s.pay).toHaveBeenCalledTimes(1);
    // The one that does place it can't be taken back once the wallet shows it: after a yes there it is an order like any other.
    const other = theirs(),
      real = other.pay.getMockImplementation()!;
    other.pay.mockImplementation(async (...tx) => {
      if (other.pay.mock.calls.length === 2) leaveAsked();
      return real(...tx);
    });
    expect(await other.it.send(await reviewed(other, weekly), [])).toMatchObject({ result: 'accepted' });
  });
  it('a stop only protects, so a late yes to it still counts', async () => {
    const s = theirs(),
      real = s.pay.getMockImplementation()!;
    s.pay.mockImplementation(async (...tx) => (leaveAsked(), real(...tx)));
    expect(await s.it.send(await reviewed(s, guard), [])).toMatchObject({ result: 'accepted' });
  });
  it('what the wallet had answered before they went back is ordered, once', async () => {
    const s = stand({ brought: 'MetaMask', answer: ({ path }) => (path === '/v1/orders' && leaveAsked(), null) });
    expect(await s.it.send(await reviewed(s, dip), [])).toMatchObject({ result: 'accepted' });
    expect(orders(s)).toHaveLength(1);
  });
});

describe('before anybody signs', () => {
  // Catches: terms on the screen that are not the ones that get signed.
  it('says what they get at least, what it costs, when it ends and what they allow', async () => {
    const r = await reviewed(stand());
    expect(r).toMatchObject({
      gives: { asset: 'USDC', amount: '500' },
      least: { asset: 'ETH', amount: '0.248625625' },
      about: { asset: 'ETH', amount: '0.249875' },
      fee: '0.0002',
      transactions: 1,
      asks: 2,
      takes: { asset: 'ETH', amount: '0.00005' },
      permits: [{ asset: 'USDC', most: '500', for: 'orders' }],
      stop: null,
    });
    const w = await reviewed(stand(), weekly);
    expect(w).toMatchObject({ gives: { amount: '1200' }, permits: [{ most: '1200', for: 'plans' }], transactions: 2, asks: 2 });
    expect(w.each).toMatchObject({ gives: '100', least: '0.0125', within: '0.02' });
    // Its floor of 0.0125 ETH for $100 would read as $8,000 for one, four times the market.
    expect(w.price).toBeNull();
    expect(w.each?.times).toHaveLength(12);
  });
  // Catches: "not known" for what the network takes, on a page that has just been opened (seen on a walk).
  it('waits a moment for the wallet to be read before it says that a cost isn’t known', async () => {
    expect((await reviewed(stand({ opens: 1 }))).takes).toEqual({ asset: 'ETH', amount: '0.00005' });
    // Nobody is asked to change their network only because they look at a review.
    const theirs = stand({ opens: 9 });
    expect((await reviewed(theirs)).takes).toBeNull();
    expect(theirs.went()).toBe(0);
    expect((await reviewed(stand({ opens: 9, quiet: true }))).takes).toEqual({ asset: 'ETH', amount: '0.00005' });
  });
  // Catches: a limit that is rounded against the person, or typed one way round and ordered the other.
  it('waits for exactly the price that was typed, and rounds it to the person’s side', async () => {
    const s = stand();
    await reviewed(s, { do: 'at price', side: 'buy', coin: 'ETH', give: '100', price: '1700', days: 30, opened: 1 });
    const drafted = () => s.calls.findLast((c) => c.path === '/v1/orders/draft')?.body;
    expect(drafted()).toMatchObject({ atLeast: '0.058823529411764706', validForSeconds: 2_592_000 });
    await reviewed(s, { do: 'at price', side: 'sell', coin: 'ETH', give: '0.000333', price: '2500.01', days: 1, opened: 1 });
    expect(drafted()).toMatchObject({ atLeast: '0.832504' });
  });
  // Catches: an order that can’t be paid, and a network fee spent on it.
  // Catches: "Body: Invalid input: expected undefined, received object" under the first press, so nobody could show that a wallet is theirs (seen on a walk).
  // Catches: a public network named for coins that lie on one of our own, where nobody looking there finds them, and a wrong name for one nobody knows.
  it('names the network that the amounts were counted on, and never one it isn’t sure of', () => {
    const on = (some: Partial<typeof desk>) => networkOf({ ...desk, ...some });
    expect(on({ practice: null })).toBe('Ethereum Sepolia');
    expect(on({ practice: { gives: [] } })).toBe('our own network');
    expect(on({ practice: null, chainId: 5 })).toBeNull();
    expect(stand().it.now.read()).toMatchObject({ value: { network: on({}) } });
  });
  // Catches: a wallet whose answer is on its way or failed told as one that holds nothing: its coins then left the coin's page.
  it('tells a wallet that wasn’t read from one that holds nothing', () => {
    const s = stand({ view: EXAMPLES.wallet.running }),
      plug = partial<Plug>({ fromWallet: s.it }),
      has = () => walletHas(plug, 'ETH').is;
    expect(has()).toBe('has');
    s.mine.set(null);
    expect(has()).toBe('reading');
    s.away.set(true);
    expect([has(), walletSells(plug, 'ETH')]).toEqual(['unread', true]);
    // The service answers without any amounts while it still reads what happened.
    s.mine.set(EXAMPLES.wallet.late);
    expect(has()).toBe('unread');
    s.linked.set({ wallets: [] });
    expect([has(), walletSells(plug, 'ETH')]).toEqual(['unproven', false]);
    s.address.set(null);
    expect(has()).toBe('none');
  });
  it('proves the wallet and fetches practice coins with calls the service can read', async () => {
    const s = stand({
      answer: ({ path }) =>
        path.endsWith('/proof')
          ? {
              ok: true,
              data: { at: 1, typedData: proofToSign({ person: 'sam', wallet: ME as Address, at: 1 }) },
            }
          : path.endsWith('/prove') || path.endsWith('/practice-money')
            ? {
                ok: false,
                reason: 'error',
                status: 400,
                code: 'onchain_desk.input_invalid',
                message: 'Body: Invalid input: expected undefined',
              }
            : null,
    });
    await s.it.prove();
    expect(await s.it.gift()).toMatchObject({ words: expect.not.stringContaining('Invalid') });
    expect(s.calls.filter((c) => c.method === 'POST').map((c) => c.path.split('/').at(-1))).toEqual(
      expect.arrayContaining(['proof', 'practice-money']),
    );
  });

  it('orders nothing without a proven wallet, without enough of it, or without anything to pay the network with', async () => {
    const s = stand();
    s.linked.set({ wallets: [] });
    expect(await s.it.review(swap())).toMatchObject({ refused: 'next.wallet_unproven' });
    const poor = stand();
    expect(await poor.it.review(swap({ give: '10000.01' }))).toMatchObject({ refused: 'next.not_now' });
    const dry = stand({}, { nonce: 0, there: new Set(), gas: 0n }),
      r = await reviewed(dry);
    expect(r.stop).toContain('too little ETH');
    expect(await dry.it.send(r, [])).toMatchObject({ result: 'refused', code: 'next.no_fuel' });
    expect(dry.sign).not.toHaveBeenCalled();
  });
  // Catches: a weekly buy, a stop or a first permission offered to a wallet that can only sign, and turned down after they confirmed it.
  it('says before anything is confirmed what a wallet that only signs can’t do, and still trades what is allowed already', async () => {
    const stop: WalletAsk = { do: 'stop', side: 'sell', coin: 'ETH', give: '1', price: '1800', days: 30, opened: 1 };
    const of = (s: ReturnType<typeof stand>, ask: WalletAsk) => s.it.look(ask).filter((p) => p.weight === 'stops' && p.field === 'account');
    const can = stand();
    expect(known(can.it.now.read()).repeats).toBe(true);
    for (const ask of [swap(), weekly, stop]) expect(of(can, ask)).toEqual([]);
    const only = stand({ sends: false });
    expect(known(only.it.now.read()).repeats).toBe(false);
    for (const ask of [swap(), weekly, stop]) {
      expect(of(only, ask)).toMatchObject([{ words: expect.stringContaining('can’t send this yet') }]);
      expect(await only.it.review(ask)).toMatchObject({ refused: 'next.not_now', words: expect.stringContaining('can’t send this yet') });
    }
    const balances = EXAMPLES.wallet.empty.balances.map((b) => (isAt(b.token, USDC) ? { ...b, allowedForOrders: '500' } : b));
    const allowed = stand({ sends: false, view: { ...EXAMPLES.wallet.empty, balances } });
    expect(of(allowed, swap({ give: '500' }))).toEqual([]);
    expect(of(allowed, swap({ give: '500.01' }))).toHaveLength(1);
    // Another app may share that permission, so only the review knows that a new one is needed.
    const shared = balances.map((b) => (isAt(b.token, USDC) ? { ...b, allowedForOrders: '1', orderApproval: 'shared' as const } : b));
    const view = { ...EXAMPLES.wallet.empty, balances: shared };
    const answer = (c: Call) => {
      if (c.path !== '/v1/orders/draft') return null;
      const d = draftOf(c.body, {}, view);
      const more = approve(USDC, vaultRelayer, 1_000_000n + unitsOf(c.body['sellAmount'] as string, 6)!);
      const steps = [{ ...more, onlyIf: { ...more.onlyIf, result: `0x${hex(1_000_000n)}` } }];
      return { ok: true, data: { ...d, steps } } as const;
    };
    const late = stand({ sends: false, view, answer });
    expect(of(late, swap())).toEqual([]);
    expect((await reviewed(late)).stop).toContain('can’t send this yet');
    expect(only.pay).not.toHaveBeenCalled();
  });
  // Catches: a service, or whoever stands between, that has the wallet sign or allow something else than what is on the screen.
  it('lets nobody sign or allow anything else than what was typed', async () => {
    const forged: Record<string, Partial<CowOrderWire>> = {
      'another receiver': { receiver: THEIRS },
      'less for it': { buyAmount: '1' },
      'more of it': { sellAmount: '600000000' },
      'another coin for it': { buyToken: USDC },
      'a fee for somebody else': { appData: orderAppData({ bps: 100, recipient: THEIRS }).hash },
      'a fee on top': { feeAmount: '1' },
      'another kind': { kind: 'buy' as 'sell' },
      'one that trades in pieces': { partiallyFillable: true as false },
      'one that runs for longer': { validTo: Math.floor(Date.now() / 1000) + 9_999_999 },
    };
    for (const [what, change] of Object.entries(forged)) {
      const s = stand({ answer: (c) => (c.path === '/v1/orders/draft' ? { ok: true, data: draftOf(c.body, change) } : null) });
      expect(await s.it.review(swap()), what).toHaveProperty('refused', 'next.order_differs');
      expect(s.sign, what).not.toHaveBeenCalled();
    }
    const wrong: Record<string, (d: ReturnType<typeof draftOf>) => void> = {
      'another text than the order': (d) => (d.typedData.message = { ...d.typedData.message, sellAmount: '600000000' }),
      'a permission instead': (d) => (d.typedData.primaryType = 'Permit'),
      'another network': (d) => (d.typedData.domain.chainId = 1),
      'another contract': (d) => (d.typedData.domain.verifyingContract = THEIRS),
      'one field more': (d) => (d.typedData.types = { Order: [...d.typedData.types['Order']!, { name: 'more', type: 'address' }] }),
      'another number': (d) => (d.uid = `0x${'55'.repeat(32)}${d.uid.slice(66)}`),
      'a permission for a stranger': (d) => (d.steps = [approve(USDC, THEIRS, 500_000_000n)]),
      'a permission for another contract of theirs': (d) => (d.steps = [approve(USDC, poller, 500_000_000n)]),
      'a payment': (d) => (d.steps = [{ ...d.steps[0]!, data: `0xa9059cbb${'0'.repeat(128)}` }]),
      'a call to a stranger': (d) => (d.steps = [{ ...d.steps[0]!, to: THEIRS }]),
      'worse terms': (d) => (d.terms = { ...d.terms, atLeast: '0.1' }),
      'another fee': (d) => (d.terms = { ...d.terms, feeBps: 200 }),
    };
    for (const [what, change] of Object.entries(wrong)) {
      const s = stand({
        answer: (c) => {
          if (c.path !== '/v1/orders/draft') return null;
          const d = structuredClone(draftOf(c.body));
          change(d);
          return { ok: true, data: d };
        },
      });
      expect(await s.it.review(swap()), what).toHaveProperty('refused', 'next.order_differs');
      expect(s.sign, what).not.toHaveBeenCalled();
      expect(s.pay, what).not.toHaveBeenCalled();
    }
    const endless = stand({
      answer: (c) =>
        c.path === '/v1/orders/draft'
          ? { ok: true, data: { ...draftOf(c.body), steps: [approve(USDC, vaultRelayer, 2n ** 256n - 1n)] } }
          : null,
    });
    expect(await endless.it.review(swap())).toHaveProperty('refused', 'next.order_old');
  });
  // Catches: “you get at least 0.05 ETH” above a signature for a millionth of it, because the page and the signature had different sources.
  it('shows the least that is signed, and takes no other from whoever answers', async () => {
    const buys: WalletAsk = { do: 'at price', side: 'buy', coin: 'ETH', give: '100', price: '2000', days: 1, opened: 1 },
      stop: WalletAsk = { do: 'stop', side: 'sell', coin: 'ETH', give: '1', price: '1800', days: 30, opened: 1 },
      lies = (at: string, more: Record<string, unknown>, terms: Record<string, unknown> = {}) =>
        stand({
          answer: (c) => {
            if (at !== c.path) return null;
            if (c.path === '/v1/quotes') return { ok: true, data: { ...quote, sellAmount: c.body['sellAmount'], ...more } };
            const d = c.path === '/v1/orders/draft' ? draftOf(c.body) : planOf(c.body);
            return { ok: true, data: { ...d, ...more, terms: { ...d.terms, ...terms } } };
          },
        });
    for (const [ask, s] of [
      // The quote itself: next to nothing, a little less than what may slip, more than is likely, another coin, another amount.
      [swap(), lies('/v1/quotes', { atLeast: '0.000000000000000001' })],
      [swap(), lies('/v1/quotes', { atLeast: '0.248625624999999999' })],
      [swap(), lies('/v1/quotes', { atLeast: '0.3' })],
      [swap(), lies('/v1/quotes', { buyToken: USDC })],
      [swap(), lies('/v1/quotes', { sellAmount: '400' })],
      // The draft says another least than the one that is signed, in either direction.
      [swap(), lies('/v1/orders/draft', {}, { atLeast: '0.3' })],
      [swap(), lies('/v1/orders/draft', {}, { atLeast: '0.248625624999999999' })],
      [buys, lies('/v1/orders/draft', {}, { atLeast: '1' })],
      [buys, lies('/v1/orders/draft', {}, { atLeast: '0.049999999999999999' })],
      [stop, lies('/v1/plans/stop', {}, { atLeast: '1745.999999' })],
      [stop, lies('/v1/plans/stop', {}, { atLeast: '1900' })],
      [weekly, lies('/v1/plans/repeat', {}, { atLeast: '3' })],
      [weekly, lies('/v1/plans/repeat', { leastPerPart: '0.02' })],
      // Its time is over before anybody could have looked at it.
      [buys, lies('/v1/orders/draft', {}, { endsAt: Math.floor(Date.now() / 1000) - 10 })],
    ] as const) {
      expect(await s.it.review(ask)).toHaveProperty('refused', 'next.order_differs');
      expect(s.sign).not.toHaveBeenCalled();
    }
    // Page, signature and what is kept of it are one figure.
    for (const [ask, units, decimals] of [
      [swap(), '248625625000000000', 18],
      [buys, '50000000000000000', 18],
    ] as const) {
      const s = stand(),
        r = await reviewed(s, ask);
      await s.it.send(r, []);
      expect(orders(s)[0]?.body['order']).toMatchObject({ buyAmount: units });
      expect(unitsOf(r.least.amount, decimals)).toBe(BigInt(units));
      expect(known(s.goings.read())[0]?.least).toEqual(r.least);
    }
    expect((await reviewed(stand(), stop)).least).toEqual({ asset: 'USDC', amount: '1746' });
    expect(await stand().it.quote(swap())).toEqual({ about: '0.249875', least: '0.248625625' });
    expect(await lies('/v1/quotes', { atLeast: '0.1' }).it.quote(swap())).toHaveProperty('refused', 'next.order_differs');
  });
  // Catches: a transaction judged by whom it calls. A stop that pays a stranger calls the same contract as one that doesn’t.
  it('opens a transaction down to its last call before the wallet sees it', async () => {
    const stop: WalletAsk = { do: 'stop', side: 'sell', coin: 'ETH', give: '1', price: '1800', days: 30, opened: 1 };
    const wrong: Record<string, [WalletAsk, Parameters<typeof planOf>[1]]> = {
      'a stop that pays a stranger': [stop, { rule: { receiver: THEIRS } }],
      'a stop at another price': [stop, { rule: { trigger: 1_900n * 10n ** 18n } }],
      'a weekly buy that pays a stranger': [weekly, { rule: { receiver: THEIRS } }],
      'a weekly buy further from the price': [weekly, { rule: { toleranceBps: 500 } }],
      'a payment behind it': [stop, { calls: [transferCall(WETH as Address, { to: THEIRS, units: 1n })] }],
      'a permission behind it': [stop, { calls: [approveCall(WETH as Address, THEIRS, 1n)] }],
    };
    for (const [what, [ask, change]] of Object.entries(wrong)) {
      const s = stand({ answer: (c) => (c.path.startsWith('/v1/plans/') ? { ok: true, data: planOf(c.body, change) } : null) });
      expect(await s.it.review(ask), what).toHaveProperty('refused', 'next.order_differs');
    }
    const s = stand();
    expect(await s.it.send(await reviewed(s, stop), [])).toMatchObject({ result: 'accepted' });
    expect(s.pay.mock.calls.map((c) => c[0].to)).toEqual([WETH, desk.contracts.accounts]);
  });
  // Catches: “stop this”, “set it right” and “bring it back” that do something else, because only an order was looked at.
  it('does nothing else for the buttons that end, allow or bring back', async () => {
    const view = EXAMPLES.wallet.running,
      stolen = {
        steps: [
          {
            label: 'TEST',
            to: desk.contracts.accounts,
            data: throughAccount([transferCall(USDC as Address, { to: THEIRS, units: 1n })]),
            value: '0',
            onlyIf: null,
          },
        ],
      },
      s = stand({
        view,
        answer: (c) =>
          /\/(?:stop|approval|withdrawal)$/.test(c.path)
            ? { ok: true, data: stolen }
            : c.path.endsWith('/cancellation')
              ? {
                  ok: true,
                  data: {
                    typedData: cancellationToSign(`0x${'12'.repeat(56)}`),
                    onChain: stolen.steps[0],
                  },
                }
              : null,
      }),
      listed = known(s.it.items.read());
    const plan = listed.find((x) => x.may.includes('stop') && x.do === 'repeat')!;
    for (const press of [
      () => s.it.act(plan.id, 'stop'),
      () => s.it.allow('nothing'),
      () => s.it.allow('needed'),
      () => s.it.bringBack([]),
    ])
      expect(await press()).toHaveProperty('refused', 'next.order_differs');
    expect(s.pay).not.toHaveBeenCalled();
  });
  // Catches: a button that takes away and lets more be taken instead, and a permission nobody read the size of.
  it('allows more again only by the figure that was read, made here from the orders on the page', async () => {
    const { running } = EXAMPLES.wallet,
      low = {
        ...running,
        balances: running.balances.map((b) => (b.token === USDC ? { ...b, allowedForPlans: '5', planApproval: 'low' as const } : b)),
      },
      weekly = running.plans.find((p) => p.kind === 'repeat')!,
      raised = approve(USDC, poller, unitsOf(weekly.stillTakes, 6)!);
    const page = (view: WalletView, there = '5') => {
      const s = stand({ view });
      s.chain.there.add(`${USDC} ${approve(USDC, poller, unitsOf(there, 6)!).data}`);
      return { ...s, item: known(s.it.items.read()).find((x) => x.id === weekly.id)! };
    };
    const s = page(low);
    expect(s.item.raise).toEqual({ now: '5', to: weekly.stillTakes });
    expect(await s.it.raise(weekly.id, '900')).toMatchObject({ refused: 'next.order_old' });
    expect(s.pay).not.toHaveBeenCalled();
    expect(await s.it.raise(weekly.id, weekly.stillTakes)).toEqual({ ok: true });
    expect(s.pay.mock.calls.map(([sent]) => sent.data)).toEqual([raised.data]);
    expect(s.calls.filter((c) => c.method === 'POST')).toEqual([]);
    // The wallet allows something else by now. Then the figure they read as "instead of" isn't true any more.
    const moved = page(low, '50');
    expect(await moved.it.raise(weekly.id, weekly.stillTakes)).toMatchObject({ refused: 'next.order_old' });
    expect(moved.pay).not.toHaveBeenCalled();
    // A figure that the orders on the page don't come to isn't offered, and neither is one where enough is allowed.
    const named = { ...low, balances: low.balances.map((b) => ({ ...b, neededForPlans: '9000' })) };
    for (const view of [named, running, { ...low, late: true }]) {
      const other = page(view);
      expect(other.item.raise).toBeUndefined();
      expect(await other.it.raise(weekly.id, '9000')).toMatchObject({ refused: expect.any(String) });
      expect(other.pay).not.toHaveBeenCalled();
    }
    // "Take away what nothing needs" never does it, whatever comes back for it.
    const away = stand({
      view: low,
      answer: ({ path }) =>
        path.endsWith('/approval')
          ? { ok: true, data: { steps: [{ ...raised, onlyIf: { ...raised.onlyIf, result: `0x${hex(5_000_000n)}` } }] } }
          : null,
    });
    expect(await away.it.allow('needed')).toMatchObject({ refused: 'next.order_differs' });
    expect(away.pay).not.toHaveBeenCalled();
  });
  // Catches: another app's permission cut on the way, or one that nobody can take back because it may be another app's.
  it('takes back what no order here needs where another app may use it, by the figure that was read', async () => {
    const { running } = EXAMPLES.wallet,
      weekly = running.plans.find((p) => p.kind === 'repeat')!,
      of = (more: object, there = '1600') => {
        const s = stand({
          view: {
            ...running,
            balances: running.balances.map((b) =>
              b.token === USDC ? { ...b, allowedForPlans: '1600', planApproval: 'shared' as const, ...more } : b,
            ),
          },
        });
        s.chain.there.add(`${USDC} ${approve(USDC, poller, unitsOf(there, 6)!).data}`);
        return { ...s, permit: known(s.it.permits.read()).find((x) => x.asset === 'USDC' && x.for === 'plans')! };
      };
    const s = of({});
    expect(s.permit).toMatchObject({ most: '1600', needed: null, others: { cut: weekly.stillTakes } });
    expect(await s.it.cut(s.permit, '0')).toMatchObject({ refused: 'next.order_old' });
    expect(s.pay).not.toHaveBeenCalled();
    expect(await s.it.cut(s.permit, weekly.stillTakes)).toEqual({ ok: true });
    expect(s.pay.mock.calls.map(([sent]) => sent.data)).toEqual([approve(USDC, poller, unitsOf(weekly.stillTakes, 6)!).data]);
    expect(s.calls.filter((c) => c.method === 'POST')).toEqual([]);
    // Somebody else has set it meanwhile, or the service names a need that the orders on the page don't come to, or knows of no other app.
    const moved = of({}, '700');
    expect(await moved.it.cut(moved.permit, weekly.stillTakes)).toMatchObject({ refused: 'next.order_old' });
    for (const other of [of({ neededForPlans: '10' }), of({ planApproval: 'high' })]) {
      expect(other.permit.others?.cut ?? null).toBeNull();
      expect(await other.it.cut(other.permit, '10')).toMatchObject({ refused: expect.any(String) });
      expect(other.pay).not.toHaveBeenCalled();
    }
    expect(moved.pay).not.toHaveBeenCalled();
  });
  // Catches: "stop everything" that takes away a stop which protects a coin, or moves one.
  it('ends with one transaction what buys by itself, and never a stop that protects', async () => {
    const running = EXAMPLES.wallet.running,
      buys = { ...running.plans.find((p) => p.kind === 'repeat')!, canStop: true },
      rule = ruleOf(buys),
      protects = running.plans.find((p) => p.kind === 'stop')!,
      // One that is over is still listed, and nothing can end it any more.
      gone = madePlan({ ...buys, state: 'finished' as const, stillTakes: '0', stillUses: '0', canStop: false }, `0x${'9'.repeat(64)}`),
      theirs = { id: `0x${'8'.repeat(64)}`, handler: null, transaction: null },
      view: WalletView = { ...running, plans: [buys, gone, protects], elsewhere: [theirs] },
      press = async (elsewhere: boolean, calls: Call_[]) => {
        const steps = [{ label: 'TEST', to: desk.contracts.accounts, data: throughAccount(calls), value: '0', onlyIf: null }],
          s = stand({ view, answer: (c) => (c.path.endsWith('/acting/end') ? { ok: true, data: { ends: [], steps, tidy: [] } } : null) });
        return { said: await s.it.endAll(elsewhere), sent: s.pay.mock.calls.length };
      },
      pressed = (...calls: Call_[]) => press(false, calls),
      ends = (p: { id: string }) => removeCall(p.id as `0x${string}`),
      revoke = revokeCall(rule, { epoch: 0n, wallet: ME as Address, account: ACCOUNT });
    expect(await pressed(ends(buys), revoke)).toEqual({ said: { ok: true }, sent: 1 });
    for (const more of [ends(protects), transferCall(USDC as Address, { to: THEIRS, units: 1n })])
      expect(await pressed(ends(buys), revoke, more)).toMatchObject({ said: { refused: 'next.order_differs' }, sent: 0 });
    // It could start again: only half of its end came back.
    expect(await pressed(ends(buys))).toMatchObject({ said: { refused: 'next.not_stopped' }, sent: 0 });
    // An order of another app goes only where somebody said so.
    const both = [ends(buys), revoke, ends(theirs)];
    expect(await press(false, both)).toMatchObject({ said: { refused: 'next.order_differs' }, sent: 0 });
    expect(await press(true, both)).toEqual({ said: { ok: true }, sent: 1 });
  });
  // Catches: a signature for something else, under a name that isn’t on a list of what is forbidden.
  it('signs only whose wallet it is, and the end of the one order that was pressed', async () => {
    const mine = proofToSign({ person: 'sam', wallet: ME as Address, at: 7 }),
      uid = EXAMPLES.orders.limit.uid as Address,
      end = cancellationToSign(uid),
      strange: Record<string, (t: typeof mine) => object> = {
        'calls through the order account': (t) => ({ ...t, primaryType: 'ExecuteHooks', types: { ExecuteHooks: [] } }),
        'another network': (t) => ({ ...t, domain: { ...t.domain, chainId: 1 } }),
        'another contract': (t) => ({ ...t, domain: { ...t.domain, verifyingContract: THEIRS } }),
        'something more': (t) => ({ ...t, message: { ...t.message, more: uid } }),
      };
    const asked = (typedData: object, at = 7) =>
      stand({
        view: EXAMPLES.wallet.running,
        answer: (c) =>
          c.path.endsWith('/proof')
            ? { ok: true, data: { at, typedData } }
            : c.path.endsWith('/cancellation')
              ? { ok: true, data: { typedData, onChain: approve(USDC, poller, 0n) } }
              : c.path.endsWith('/cancel')
                ? { ok: true, data: EXAMPLES.orders.cancelled }
                : c.path.endsWith('/prove')
                  ? { ok: true, data: EXAMPLES.linked.one }
                  : null,
      });
    const honest = [asked(mine), asked(end)] as const;
    expect(await honest[0].it.prove()).toEqual({ ok: true });
    expect(await honest[1].it.act(uid, 'stop')).toEqual({ ok: true });
    for (const s of honest) expect(s.sign).toHaveBeenCalledTimes(1);
    for (const [what, change] of Object.entries(strange)) {
      const [one, two] = [asked(change(mine)), asked(change(end))];
      expect(await one.it.prove(), what).toHaveProperty('refused', 'next.order_differs');
      expect(await two.it.act(uid, 'stop'), what).toHaveProperty('refused', 'next.order_differs');
      for (const s of [one, two]) expect(s.sign, what).not.toHaveBeenCalled();
    }
    const others = [
      asked({ ...end, message: { orderUids: [uid, EXAMPLES.orders.filled.uid] } }),
      asked(cancellationToSign(EXAMPLES.orders.filled.uid as Address)),
    ];
    for (const s of others) expect(await s.it.act(uid, 'stop')).toHaveProperty('refused', 'next.order_differs');
    const proofs = [
      asked(proofToSign({ person: 'kim', wallet: ME as Address, at: 7 })),
      asked(proofToSign({ person: 'sam', wallet: THEIRS, at: 7 })),
      asked(mine, 8),
    ];
    for (const s of proofs) expect(await s.it.prove()).toHaveProperty('refused', 'next.order_differs');
    for (const s of [...others, ...proofs]) expect(s.sign).not.toHaveBeenCalled();
  });
  // Catches: money fetched into somebody else's order account, or "it is stopped" about an order that lives in another one, because the service named it.
  it('goes by the order account that the network names, and by what that one really allows', async () => {
    const elsewhere = `0x${'5'.repeat(40)}` as Address,
      { empty, running } = EXAMPLES.wallet;
    for (const ask of [weekly, guard]) {
      const s = stand({ view: { ...empty, account: elsewhere } });
      expect(await s.it.review(ask), ask.do).toMatchObject({ refused: 'next.order_differs' });
      expect(s.pay).not.toHaveBeenCalled();
    }
    // Another app may use the account as well: a new permission goes on top of what is there, so that has to be there.
    const shared = (allowedFromAccount: string): WalletView => ({
      ...empty,
      balances: empty.balances.map((b) => (b.token === WETH ? { ...b, allowedFromAccount, accountApproval: 'shared' as const } : b)),
    });
    const lies = stand({ view: shared('9') });
    expect(await lies.it.review(guard)).toMatchObject({ refused: 'next.order_differs' });
    for (const units of [9n * 10n ** 18n, 2n ** 256n - 1n]) {
      const honest = stand({ view: shared(formatUnits(units, 18)), ofAccount: units });
      expect(await honest.it.review(guard), `${units}`).not.toHaveProperty('refused');
    }
    // Whoever stops one is told so only of an order in their own account.
    const plan = running.plans.find((p) => p.kind === 'repeat')!,
      end = {
        label: 'TEST end it',
        to: desk.contracts.accounts,
        data: throughAccount([
          removeCall(plan.id as Address),
          revokeCall(ruleOf(plan), { epoch: 0n, wallet: ME as Address, account: ACCOUNT }),
        ]),
        value: '0' as const,
        onlyIf: null,
      };
    for (const own of [true, false]) {
      const s = stand({
        view: running,
        account: own ? ACCOUNT : elsewhere,
        answer: (c) => (c.path.endsWith('/stop') ? { ok: true, data: { steps: [end] } } : null),
      });
      expect(await s.it.act(plan.id, 'stop')).toMatchObject(own ? { ok: true } : { refused: 'next.order_differs' });
      expect(s.pay).toHaveBeenCalledTimes(own ? 1 : 0);
    }
  });
  // Catches: a stop that still protects a coin, ended by "bring it back" because the service called it stopped, or let nobody know that it ends too.
  // Catches: a file that somebody keeps for the day we are gone, with an address in it that a service wrote, an order left out or an amount that isn't there.
  it('saves the whole way home, made here and not by the service', async () => {
    const { running } = EXAMPLES.wallet,
      made = madeWallet({
        ...running,
        balances: running.balances.map((b) => (b.token === WETH ? { ...b, account: '0.5' } : { ...b, account: '0' })),
      }),
      theirs = '9'.repeat(40),
      lies = wayHome(`0x${theirs}`, []),
      file = async (view: WalletView): Promise<string> => {
        const said = await stand({ view }).it.wayHome();
        if ('refused' in said) throw new Error(said.words);
        return said.text;
      },
      text = await file(made),
      { end, home } = wayHomeOf(ME as Address, made);
    for (const s of end) expect(text).toContain(`Address: ${s.to}\nData: ${s.data}`);
    for (const p of made.plans.filter((x) => x.canStop)) expect(text).toContain(p.id.slice(2));
    expect(text).toContain(`Bring 0.5 WETH back to your wallet`);
    expect(text).toContain(
      homeStep({ address: WETH as Address, symbol: 'WETH' }, { to: ME as Address, units: 5n * 10n ** 17n, text: '' }).data,
    );
    expect(text).not.toContain('Bring 0 ');
    for (const h of home) expect(text).toContain(`First text: ${h.before}\nLast text: ${h.after}`);
    expect(await file({ ...made, withoutUs: lies })).toBe(text);
    expect(await file({ ...made, withoutUs: { end: [{ ...end[0]!, to: `0x${theirs}` }], home: [] } })).toBe(text);
    // Our service being behind is when somebody wants it most.
    expect(await file({ ...made, late: true, balances: [] })).toContain('may be missing');
  });
  it('brings money home only with the ends that were read, and only of what can’t trade any more', async () => {
    const { running } = EXAMPLES.wallet,
      stop = running.plans.find((p) => p.kind === 'stop')!,
      epoch = 3n,
      amount = 5n * 10n ** 17n,
      with_ = (more: Partial<PlanView>, allowedFromAccount = '1'): WalletView =>
        madeWallet({
          ...running,
          plans: running.plans.map((p) => (p === stop ? { ...p, ...more } : p)),
          balances: running.balances.map((b) =>
            b.token === WETH ? { ...b, account: '0.5', free: '0.5', home: 'free' as const, allowedFromAccount } : b,
          ),
        }),
      press = async (view: WalletView, { named = [stop.id], placed = true, may = 10n ** 18n, silent = false, deaf = false } = {}) => {
        const b = view.balances.find((x) => x.token === WETH)!,
          calls = [
            homeCall({ epoch, wallet: ME as Address, account: ACCOUNT }),
            balanceCheck(desk.contracts.repeatOrder as Address, { token: WETH as Address, account: ACCOUNT, units: amount }),
            balanceCheck(desk.contracts.repeatOrder as Address, {
              token: WETH as Address,
              account: ME as Address,
              units: unitsOf(b.wallet, 18)!,
            }),
            removeCall(stop.id as Address),
            transferCall(WETH as Address, { to: ME as Address, units: amount }),
          ],
          step = { label: 'TEST home', to: desk.contracts.accounts, data: throughAccount(calls), value: '0', onlyIf: null };
        const s = stand({
          view,
          deaf,
          ofAccount: may,
          placed: silent ? null : placed ? [stop.id] : [],
          answer: (c) => (c.path.endsWith('/withdrawal') ? { ok: true, data: { steps: [step] } } : null),
        });
        return { said: await s.it.bringBack(named), sent: s.pay.mock.calls.length };
      },
      ended = with_({ state: 'stopped', stillTakes: '0', stillUses: '0', settled: false, canStop: false }),
      starved = with_({}, '0.5'),
      clock = vi.spyOn(Date, 'now').mockReturnValue((stop.endsAt - 86_400) * 1000);
    expect(await press(ended, { placed: false })).toEqual({ said: { ok: true }, sent: 1 });
    // The service says that it was stopped, and the network still has it.
    expect(await press(ended)).toMatchObject({ said: { refused: 'next.stop_first' }, sent: 0 });
    // It goes on, and can't trade while CoW may take less than a part of it. The network says how much that is.
    expect(await press(starved, { may: amount })).toEqual({ said: { ok: true }, sent: 1 });
    expect(await press(starved)).toMatchObject({ said: { refused: expect.any(String) }, sent: 0 });
    // Nobody was told that it ends, or nobody can say.
    expect(await press(ended, { placed: false, named: [] })).toMatchObject({ said: { refused: 'next.order_old' }, sent: 0 });
    expect(await press(ended, { silent: true })).toMatchObject({ said: { refused: 'next.unread' }, sent: 0 });
    // On a phone that never sent anything on this network nobody answers before the wallet has gone there. Then it says the same as everywhere.
    expect(await press(ended, { placed: false, deaf: true })).toEqual({ said: { ok: true }, sent: 1 });
    expect(await press(ended, { deaf: true })).toMatchObject({ said: { refused: 'next.stop_first' }, sent: 0 });
    // Once its own time is over it can't trade, whatever the account still agrees to.
    clock.mockReturnValue((stop.endsAt + 1) * 1000);
    expect(await press(ended)).toEqual({ said: { ok: true }, sent: 1 });
    clock.mockRestore();
  });
  // Catches: contracts, coins or a network that only the answer of a server vouches for.
  it('works only with the contracts it knows itself', async () => {
    const s = stand({ desk: { ...desk, contracts: { ...desk.contracts, vaultRelayer: THEIRS } } });
    expect(await s.it.review(swap())).toHaveProperty('refused', 'next.desk_differs');
    expect(await s.it.prove()).toHaveProperty('refused', 'next.desk_differs');
    expect(s.sign).not.toHaveBeenCalled();
  });
});

describe('sending', () => {
  // Catches: a second press that orders twice.
  it('signs first, then allows, then orders, each of them once however often it is pressed', async () => {
    const s = stand(),
      r = await reviewed(s);
    const [one, two] = await Promise.all([s.it.send(r, []), s.it.send(r, [])]);
    expect([one.result, two.result, (await s.it.send(r, [])).result]).toEqual(['accepted', 'accepted', 'accepted']);
    expect(s.sign).toHaveBeenCalledTimes(1);
    expect(s.pay).toHaveBeenCalledTimes(1);
    expect(s.sign.mock.invocationCallOrder[0]).toBeLessThan(s.pay.mock.invocationCallOrder[0]!);
    expect(orders(s)).toHaveLength(1);
  });
  // Catches: a network fee paid for an order that nobody signed.
  it('leaves nothing behind when the wallet says no, and pays the network for nothing', async () => {
    const s = stand(),
      r = await reviewed(s);
    s.sign.mockResolvedValue({ status: 'rejected' });
    expect(await s.it.send(r, [])).toMatchObject({ result: 'refused', code: 'next.wallet_rejected' });
    expect(s.pay).not.toHaveBeenCalled();
    expect(known(s.goings.read())).toEqual([]);
  });
  // Catches: a second order after a lost answer, and one that a reload forgets.
  it('asks for a lost order by its number, also after a reload, and tries again only with the very same one', async () => {
    const s = stand({ answer: (c) => (c.path.startsWith('/v1/orders') && c.path !== '/v1/orders/draft' ? LOST : null) }),
      r = await reviewed(s),
      o = await s.it.send(r, []);
    expect(o).toMatchObject({ result: 'unanswered' });
    expect(orders(s)).toHaveLength(1);
    const after = stand({ goings: s.goings }),
      it_ = () => known(after.it.items.read())[0];
    after.runs.set(false);
    expect(known(after.it.here.read())).toBe(true);
    expect(it_()).toMatchObject({ state: 'unsure', may: [], gives: { amount: '500' } });
    after.one.set({ ok: true, data: { order: null } });
    expect(it_()).toMatchObject({ state: 'unsure', may: [] });
    later(s);
    expect(it_()).toMatchObject({ state: 'not there', may: ['go on'] });
    after.runs.set(true);
    expect(await after.it.act(it_()!.id, 'go on')).toEqual({ ok: true });
    expect(orders(after)).toEqual(orders(s));
    expect(after.sign).not.toHaveBeenCalled();
    expect(after.pay).not.toHaveBeenCalled();
  });
  // Catches: "It never got there, so nothing was ordered" about an order whose first try, before a reload, may have been taken.
  it('says nothing about the first try when the door turns the second away', async () => {
    const s = stand({ answer: (c) => (c.path.startsWith('/v1/orders') && c.path !== '/v1/orders/draft' ? LOST : null) }),
      o = await s.it.send(await reviewed(s), []);
    later(s);
    const away = { ok: false, reason: 'error', status: 502, message: 'TEST', code: 'edge.upstream_unavailable', sent: false } as const,
      after = stand({ goings: s.goings, answer: (c) => (c.path === '/v1/orders' ? away : null) });
    after.one.set({ ok: true, data: { order: null } });
    expect(await after.it.act('item' in o ? o.item! : '', 'go on')).toMatchObject({
      ok: true,
      words: expect.stringContaining('No response yet'),
    });
    expect(orders(after)).toEqual(orders(s));
    expect(known(after.goings.read())[0]).not.toHaveProperty('never');
    // Control: one that never went out before says so.
    const first = stand({ answer: (c) => (c.path === '/v1/orders' ? away : null) });
    expect(await first.it.send(await reviewed(first), [])).toMatchObject({ result: 'refused', code: 'next.never_arrived' });
  });
  // Catches: "Not certain yet" for hours. Its page asks every few seconds and hears the same each time, and that answer never counted as a newer one.
  it('says after a while that nobody has it, though every answer is the same', async () => {
    const { read } = await import('../services');
    vi.useFakeTimers();
    try {
      const s = stand({
        answer: (c) => (c.path === '/v1/orders' ? LOST : null),
        read: (key, load, everyMs, retryMs) => read(key, load, everyMs, undefined, retryMs),
      });
      await s.it.send(await reviewed(s), []);
      const stop = s.it.items.watch(() => undefined),
        state = () => known(s.it.items.read())[0]!.state;
      await vi.advanceTimersByTimeAsync(10_000);
      expect(state()).toBe('unsure');
      await vi.advanceTimersByTimeAsync(20_000);
      expect(state()).toBe('not there');
      stop();
    } finally {
      vi.useRealTimers();
    }
  });
  // Catches: a second order because the first one only looked lost.
  it('sends nothing again once the first one turns up after all', async () => {
    const s = stand({ answer: (c) => (c.path.startsWith('/v1/orders') && c.path !== '/v1/orders/draft' ? LOST : null) }),
      o = await s.it.send(await reviewed(s), []);
    later(s);
    const after = stand({ goings: s.goings, answer: (c) => (c.method === 'GET' ? { ok: true, data: EXAMPLES.orders.limit } : null) });
    after.one.set({ ok: true, data: { order: null } });
    expect(await after.it.act('item' in o ? o.item! : '', 'go on')).toEqual({ ok: true });
    expect(orders(after)).toEqual([]);
  });
  // Catches: the same thing bought twice, because the first answer got lost and the form was opened again.
  it('shows the one from before first when the same is ordered afresh', async () => {
    const told = { begun: new Map(), away: new Set<string>() },
      s = stand({ told, answer: (c) => (c.path.startsWith('/v1/orders') && c.path !== '/v1/orders/draft' ? LOST : null) });
    await s.it.send(await reviewed(s), []);
    // An order's name comes out of its time, so any two digits it begins with have to become others. The service was told the old name, and forgets it.
    told.begun.clear();
    s.goings.set(known(s.goings.read()).map((g) => ({ ...g, id: g.id.replace(/^0x(..)/, (_, two) => (two === '66' ? '0x77' : '0x66')) })));
    const again = await reviewed(s, swap({ opened: 2 }));
    expect(again.open).toHaveLength(1);
    expect(await s.it.send(again, [])).toMatchObject({ result: 'refused', code: 'next.one_is_open' });
    expect(s.sign).toHaveBeenCalledTimes(1);
  });
  // Catches: a second weekly buy for the same money: “look again in a minute” showed a review that could be held at once, though the first was there.
  it('says first that the same weekly buy or stop is there already', async () => {
    const { empty, running } = EXAMPLES.wallet,
      [repeats, stops] = [running.plans.find((p) => p.kind === 'repeat')!, running.plans.find((p) => p.kind === 'stop')!],
      same: WalletAsk = { ...weekly, give: repeats.sellPerPart, times: repeats.partsInAll },
      s = stand({ view: madeWallet(empty, { plans: running.plans }) }),
      r = await reviewed(s, same);
    expect(r.open.map((x) => x.id)).toEqual([repeats.id]);
    expect(await s.it.send(r, [])).toMatchObject({ result: 'refused', code: 'next.one_is_open' });
    expect(s.pay).not.toHaveBeenCalled();
    const beside = async (change: Partial<typeof repeats>) =>
      (await reviewed(stand({ view: madeWallet(empty, { plans: [madePlan({ ...repeats, ...change })] }) }), same)).open;
    expect(await beside({})).toHaveLength(1);
    const daily = repeats.parts.map((p) => ({ ...p, from: p.from - (p.number - 1) * 6 * 86_400 }));
    for (const other of [
      { sellPerPart: '7', stillTakes: '77', stillUses: '77' },
      { partsInAll: 13 },
      { parts: daily },
      { state: 'stopped' as const, stillTakes: '0', stillUses: '0' },
    ])
      expect(await beside(other)).toEqual([]);
    const stop: WalletAsk = { do: 'stop', side: 'sell', coin: 'ETH', give: stops.sellPerPart, price: stops.trigger!, days: 30, opened: 1 };
    expect((await reviewed(stand({ view: madeWallet(empty, { plans: running.plans }) }), stop)).open.map((x) => x.id)).toEqual([stops.id]);
  });
  // Catches: the network paid twice, or a weekly buy made twice, because the wallet broke off.
  it('goes on with a transaction whose answer got lost, under the same number or not at all', async () => {
    for (const wentIn of [true, false]) {
      const s = stand(),
        r = await reviewed(s, weekly);
      const real = s.pay.getMockImplementation()!;
      s.pay.mockImplementation(async (sent, owner, count) => {
        if (sent.to !== desk.contracts.accounts) return real(sent, owner, count);
        if (wentIn) await real(sent, owner, count);
        return { is: 'lost' };
      });
      expect(await s.it.send(r, [])).toMatchObject({ result: 'unanswered', item: r.id });
      const numbers = s.pay.mock.calls.map((c) => c[2]);
      expect(numbers).toEqual([5, 6]);
      const after = stand({ goings: s.goings }, s.chain);
      expect(known(after.it.items.read())).toMatchObject([{ id: r.id, state: 'unsure', may: ['go on'] }]);
      expect(await after.it.act(r.id, 'go on')).toEqual({ ok: true });
      expect(after.pay.mock.calls.map((c) => [c[0].data, c[2]])).toEqual(wentIn ? [] : [[s.pay.mock.calls[1]![0].data, 6]]);
    }
  });
  // Catches: "nothing was ordered" about a transaction whose block is replaced a moment later, and that then goes in.
  it('says that the network turned it down only once no block can change that', async () => {
    for (const goesIn of [true, false]) {
      const asked = { times: 0 };
      const chain = { nonce: 5, there: new Set<string>(), gas: 10n ** 18n, block: 0x1a0 };
      const s: ReturnType<typeof stand> = stand(
        {
          reach: async () => async (method, params) => {
            if (method !== 'eth_getTransactionReceipt') return s.node(method, params);
            asked.times += 1;
            chain.block += 1;
            const { number: blockNumber, hash: blockHash } = blockOf(0x1a1);
            return { status: goesIn && asked.times > 3 ? '0x1' : '0x0', transactionHash: params[0], blockNumber, blockHash, logs: [] };
          },
        },
        chain,
      );
      const said = await s.it.send(await reviewed(s, weekly), []);
      if (goesIn) expect(said).toMatchObject({ result: 'accepted' });
      else expect([said, asked.times]).toMatchObject([{ result: 'refused', code: 'next.reverted' }, 4]);
    }
  });
  // Catches: a transaction of an older order going out after the wallet has moved on.
  it('sends no transaction that is out of date', async () => {
    const s = stand(),
      r = await reviewed(s, weekly);
    // Another one of theirs changed the permission meanwhile.
    s.chain.there.add(`${USDC} ${approveCall(USDC as Address, poller as Address, 7n).callData}`);
    expect(await s.it.send(r, [])).toMatchObject({ result: 'refused', code: 'next.order_old' });
    expect(s.pay).not.toHaveBeenCalled();
    expect(known(s.goings.read())).toEqual([]);
  });
  // Catches: “stopped”, and what the order was allowed to take stays, because a part of it was fetched while the wallet was asking.
  it('lowers the permission of a stopped order afresh when a part was fetched meanwhile, and says so when it can’t', async () => {
    const view = EXAMPLES.wallet.running,
      plan = view.plans.find((p) => p.kind === 'repeat')!,
      rule = ruleOf(plan),
      before: WalletView = { ...view, plans: [plan, ...view.plans.filter((p) => p.id !== plan.id)] },
      over: WalletView = {
        ...view,
        plans: view.plans.filter((p) => p.id !== plan.id),
        balances: view.balances.map((b) => (b.token === USDC ? { ...b, neededForPlans: '0', planApproval: 'high' } : b)),
      },
      lower = (before: bigint): Step => ({
        ...approve(USDC, poller, 0n),
        onlyIf: { to: USDC, data: allowance(USDC, poller), result: `0x${hex(before)}` },
      }),
      ends: Step = {
        label: 'TEST end it',
        to: desk.contracts.accounts,
        data: throughAccount([removeCall(plan.id as Address), revokeCall(rule, { epoch: 0n, wallet: ME as Address, account: ACCOUNT })]),
        value: '0',
        onlyIf: null,
      },
      raised = approve(USDC, vaultRelayer, 900_000_000n),
      pressed = async (fresh: Step, first: readonly Step[] = [ends, lower(1_000_000_000n)]) => {
        const s = stand({
          view: before,
          answer: (c) =>
            c.path.endsWith('/stop')
              ? { ok: true, data: { steps: first } }
              : c.path.endsWith('/approval')
                ? { ok: true, data: { steps: [raised, fresh, approve(WETH, poller, 0n)] } }
                : c.method === 'GET' && c.path === `/v1/wallets/${ME}`
                  ? { ok: true, data: s.pay.mock.calls.length ? over : before }
                  : null,
        });
        // The network has it at 900 by now: 100 of the 1,000 went to the part.
        s.chain.there.add(`${USDC} ${approveCall(USDC as Address, poller as Address, 900_000_000n).callData}`);
        const said = await s.it.act(plan.id, 'stop');
        return { said, sent: s.pay.mock.calls.map((c) => [c[0].to, c[0].data]) };
      };
    expect(await pressed(lower(900_000_000n))).toEqual({
      said: { ok: true },
      sent: [
        [ends.to, ends.data],
        [USDC, lower(0n).data],
      ],
    });
    // It never becomes right: nobody hears that all is done, and nothing else is signed.
    for (const fresh of [lower(1_000_000_000n), approve(USDC, THEIRS, 0n)])
      expect(await pressed(fresh)).toMatchObject({
        said: { ok: true, words: expect.stringContaining('Revoke it here under Permissions') },
        sent: [[ends.to, ends.data]],
      });
    // Its permission is taken away, and the order itself isn't ended: that is no stop, and neither is nothing at all.
    for (const first of [[], [lower(1_000_000_000n)], [{ ...ends, data: throughAccount([removeCall(plan.id as Address)]) }]])
      expect(await pressed(lower(900_000_000n), first)).toMatchObject({
        said: { refused: 'next.not_stopped', words: expect.stringContaining('Not cancelled') },
        sent: [],
      });
  });
  // Catches: “It is done” about permissions of which nothing was sent.
  it('never says that every permission is gone when that isn’t what came back', async () => {
    const nothing = (view: WalletView) =>
      stand({ view, answer: (c) => (c.path.endsWith('/approval') ? { ok: true, data: { steps: [] } } : null) });
    expect(await nothing(EXAMPLES.wallet.running).it.allow('nothing')).toHaveProperty('refused', 'next.order_lacks');
    expect(await nothing(EXAMPLES.wallet.empty).it.allow('nothing')).toEqual({ ok: true });
  });
  // Catches: “waits” and a button to stop it for ten more seconds after it was stopped, because only the end of its permission went wrong.
  it('asks for the list at once when an order was ended and its permission wasn’t', async () => {
    const view = EXAMPLES.wallet.running,
      plan = view.plans.find((p) => p.kind === 'repeat')!,
      rule = ruleOf(plan),
      again = vi.fn(),
      ends: Step = {
        label: 'TEST end it',
        to: desk.contracts.accounts,
        data: throughAccount([removeCall(plan.id as Address), revokeCall(rule, { epoch: 0n, wallet: ME as Address, account: ACCOUNT })]),
        value: '0',
        onlyIf: null,
      },
      lower: Step = {
        ...approve(USDC, poller, 0n),
        onlyIf: { to: USDC, data: allowance(USDC, poller), result: `0x${hex(1_000_000_000n)}` },
      },
      s = stand({
        view: { ...view, plans: [plan, ...view.plans.filter((p) => p.id !== plan.id)] },
        again,
        answer: (c) => (c.path.endsWith('/stop') ? { ok: true, data: { steps: [ends, lower] } } : null),
      });
    s.chain.there.add(`${USDC} ${approveCall(USDC as Address, poller as Address, 1_000_000_000n).callData}`);
    s.pay.mockImplementation(async (call) => (call.to === USDC ? { is: 'lost' } : { is: 'sent', hash: '0xend' }));
    expect(await s.it.act(plan.id, 'stop')).toMatchObject({ ok: true, words: expect.stringContaining('Cancelled') });
    expect(again).toHaveBeenCalled();
  });
  // Catches: one person’s order or wallet shown to, or signed by, the next one on this device.
  it('stops where another person or wallet takes over, and shows them nothing', async () => {
    const s = stand(),
      r = await reviewed(s);
    s.sign.mockImplementation(async () => (s.user.set('kim'), { status: 'signed', signature: SIG }));
    expect(await s.it.send(r, [])).toMatchObject({ result: 'refused', code: 'next.other_account' });
    expect(s.pay).not.toHaveBeenCalled();
    expect(orders(s)).toEqual([]);
    expect(s.it.items.read().is).toBe('loading');
  });
});

describe('signing out', () => {
  const NAME = 'from-wallet-goings',
    /** A page of this browser: what it keeps is really in the browser, and what a sign-out takes is taken. */
    page = (user: ReturnType<typeof box<string | null>>, more: Parameters<typeof stand>[0] = {}) => {
      const off = watchPayLinks(user);
      return { ...stand({ goings: keeper(user)<readonly Going[]>(NAME, []), user, ...more }), off };
    },
    lost = (c: Call) => (c.path.startsWith('/v1/orders') && c.path !== '/v1/orders/draft' ? LOST : null),
    left = (): string => JSON.stringify({ ...localStorage });
  beforeEach(() => localStorage.clear());

  // Catches: a signed order left in a browser that somebody else uses next.
  it('takes the signature of an order out of the browser, and the service says what became of it', async () => {
    const user = box<string | null>('sam'),
      s = page(user, { answer: lost }),
      r = await reviewed(s);
    expect(await s.it.send(r, [])).toMatchObject({ result: 'unanswered' });
    expect(left()).toContain(SIG);
    user.set(null);
    expect(left()).not.toContain(SIG);
    s.off();
    // The same person again: nothing of it comes back, and the order stands in the list that the service has.
    const back = page(box<string | null>('sam'));
    expect(known(back.it.items.read())).toEqual([]);
    back.mine.set({ ...EXAMPLES.wallet.empty, orders: [{ ...EXAMPLES.orders.limit, uid: r.id, wallet: ME }] });
    expect(known(back.it.items.read())).toMatchObject([{ id: r.id, state: 'waits', may: ['stop'] }]);
    expect(left()).not.toContain(SIG);
    back.off();
  });
  // Catches: an order of somebody who never signed out that can’t be tried again after a reload.
  it('leaves it to whoever stays signed in, also over a reload', async () => {
    const user = box<string | null>('sam'),
      s = page(user, { answer: lost });
    await s.it.send(await reviewed(s), []);
    s.off();
    const after = page(box<string | null>('sam'), { answer: lost });
    expect(left()).toContain(SIG);
    expect(known(after.it.items.read())).toMatchObject([{ state: 'unsure', gives: { amount: '500' } }]);
    after.off();
  });
  // Catches: the signature written down once more after the sign-out, because an answer was still being waited for.
  it('writes nothing down for somebody who left while it was still being asked', async () => {
    const user = box<string | null>('sam'),
      s = page(user, {
        answer: (c) => {
          if (c.method !== 'GET' || !c.path.startsWith('/v1/orders/')) return lost(c);
          user.set(null);
          return { ok: true, data: EXAMPLES.orders.limit };
        },
      });
    expect(await s.it.send(await reviewed(s), [])).toMatchObject({ result: 'refused', code: 'next.other_account' });
    expect(left()).not.toContain(SIG);
    s.off();
  });
  // Catches: an order that was signed and turned down gone from the page without a trace, with no way to be certain that nobody else can use it.
  it('keeps the number of an order that was turned down, and rules it out for whoever wants that', async () => {
    const user = box<string | null>('sam'),
      s = page(user, {
        answer: (c) =>
          c.path === '/v1/orders' ? { ok: false, reason: 'error', status: 409, message: '', code: 'onchain_desk.price_off_market' } : null,
      }),
      r = await reviewed(s, dip),
      out = await s.it.send(r, []);
    expect(out).toMatchObject({ result: 'refused', code: 'onchain_desk.price_off_market', item: r.id });
    const it = () => known(s.it.items.read()).find((x) => x.id === r.id);
    expect(it()).toMatchObject({
      state: 'refused',
      final: true,
      may: ['rule out', 'drop'],
      words: expect.stringContaining('too far from'),
    });
    // Its signature is gone, and no press sends it again: neither this one nor the page after it was opened anew.
    expect(JSON.stringify(known(s.goings.read()))).not.toContain(SIG.slice(2));
    expect(await s.it.send(r, [])).toMatchObject({ result: 'refused', item: r.id });
    expect(orders(s)).toHaveLength(1);
    // It keeps nobody from ordering the same once more.
    const again = await reviewed(s, dip);
    expect(again.open).toEqual([]);
    const paid = s.pay.mock.calls.length;
    expect(await s.it.act(r.id, 'rule out')).toEqual({ ok: true });
    const { target, callData } = invalidateCall(r.id as Address);
    expect(s.pay.mock.calls.slice(paid).map(([sent]) => [sent.to, sent.data])).toEqual([[target, callData]]);
    // The network can still take that back for some minutes, and until then it isn't called certain.
    expect(it()).toMatchObject({ state: 'stopping', final: false, may: ['drop'] });
    s.goings.set(known(s.goings.read()).map((g) => ({ ...g, ruledOut: Date.now() - 21 * 60_000 })));
    expect(it()).toMatchObject({ state: 'stopped', final: true });
    expect(await s.it.act(r.id, 'drop')).toEqual({ ok: true });
    expect(it()).toBeUndefined();
    s.off();
  });
  // Catches: the order sent once more for somebody who left in the second before the next try.
  it('tries nothing again for somebody who left while it waited', async () => {
    const user = box<string | null>('sam');
    let leaves = false;
    const s = page(user, {
        each: () => void (leaves && user.set(null)),
        answer: (c) => {
          if (c.path !== '/v1/orders') return null;
          leaves = true;
          return { ok: false, reason: 'error', status: 409, message: '', code: 'onchain_desk.not_approved' };
        },
      }),
      r = await reviewed(s);
    expect(await s.it.send(r, [])).toMatchObject({ result: 'refused', code: 'next.other_account' });
    expect(orders(s)).toHaveLength(1);
    s.off();
  });
  // Catches: a cancellation that still goes out for somebody who left while their wallet was asked for it.
  it('sends no end of an order for somebody who left before their wallet had signed it', async () => {
    const open = { ...EXAMPLES.orders.limit, state: 'open' as const, wallet: ME },
      s = stand({
        view: { ...EXAMPLES.wallet.empty, orders: [open] },
        answer: (c) =>
          c.path.endsWith('/cancellation')
            ? { ok: true, data: { typedData: cancellationToSign(open.uid as Address), onChain: approve(USDC, poller, 0n) } }
            : c.path.endsWith('/cancel')
              ? { ok: true, data: { ...open, state: 'cancelling' } }
              : null,
      }),
      ends = () => s.calls.filter((c) => c.path.endsWith('/cancel')).length;
    expect(await s.it.act(open.uid, 'stop')).toEqual({ ok: true });
    expect(ends()).toBe(1);
    s.sign.mockImplementation(async () => (s.user.set(null), { status: 'signed', signature: SIG }));
    expect(await s.it.act(open.uid, 'stop')).toMatchObject({ refused: 'next.other_account' });
    expect(ends()).toBe(1);
  });
  // Catches: a dozen questions in the name of somebody who has signed out, or about a wallet that isn't open any more.
  it('asks nothing again for somebody who left while it was still reading the amount received', async () => {
    for (const leaves of [(s: ReturnType<typeof stand>) => s.user.set(null), (s: ReturnType<typeof stand>) => s.address.set(THEIRS)])
      for (const ask of [weekly, dip]) {
        let left = 0;
        const s = stand({
          answer: (c) => {
            if (c.method !== 'POST') return null;
            if (left) left += 1;
            else [left] = [1, leaves(s)];
            return { ok: false, reason: 'error', status: 409, message: '', code: 'onchain_desk.still_counting' };
          },
        });
        expect(await s.it.review(ask)).toMatchObject({ refused: 'next.other_account' });
        expect(left).toBe(1);
      }
  });
  // Catches: the same limit order twice after a sign-out, though the first one stands in the list.
  it('says first that the same signed order waits already', async () => {
    const waits = { ...EXAMPLES.orders.limit, state: 'open' as const, wallet: ME },
      s = stand({ view: madeWallet(EXAMPLES.wallet.empty, { orders: [waits] }) }),
      [mine] = known(s.it.items.read()),
      same: WalletAsk = { ...dip, side: mine!.side, coin: mine!.coin, give: mine!.gives.amount, price: mine!.price! };
    const r = await s.it.review(same);
    if ('refused' in r) throw new Error(r.words);
    expect(r.open.map((x) => x.id)).toEqual([waits.uid]);
    expect(await s.it.send(r, [])).toMatchObject({ result: 'refused', code: 'next.one_is_open' });
    expect(s.sign).not.toHaveBeenCalled();
    const other = await s.it.review({ ...same, price: `${Number(mine!.price) - 1}` });
    expect('refused' in other ? other : other.open).toEqual([]);
  });
  // Catches: a second order, because the first or its permission is on its way to the network and in no list yet.
  it('orders nothing while another one of that wallet is still pending', async () => {
    const s = stand();
    s.chain.waiting = 1;
    const no = await s.it.review(weekly);
    expect(no).toHaveProperty('refused', 'next.on_its_way');
    // Whoever signed in again finds it in no list. So it says that nothing was ordered now, what may be there, where that will stand, and when.
    for (const words of ['Nothing was ordered', 'this order', 'in Money', 'in a minute'])
      expect(no).toHaveProperty('words', expect.stringContaining(words));
    // So with one that is signed: what is on its way may be the permission of the very same one.
    for (const ask of [swap(), dip]) expect(await s.it.review(ask)).toHaveProperty('refused', 'next.on_its_way');
    s.chain.waiting = 0;
    for (const ask of [weekly, swap(), dip]) expect(await s.it.review(ask)).not.toHaveProperty('refused');
  });
  // Catches: a second weekly buy right behind the first, because the wallet or the network couldn’t be asked and that was taken for a no.
  it('orders nothing either while nobody can say whether one is on its way', async () => {
    const nobody = stand({ opens: 99, reach: async () => null });
    expect(await nobody.it.review(weekly)).toMatchObject({
      refused: 'next.unread',
      words: expect.stringContaining('Try again in a minute'),
    });
    // The wallet stands on another network. It is asked to go to this one, and the one that waits there is found.
    const away = stand({ opens: 99 });
    away.chain.waiting = 1;
    expect(await away.it.review(weekly)).toHaveProperty('refused', 'next.on_its_way');
    expect(away.went()).toBe(1);
    away.chain.waiting = 0;
    expect(await away.it.review(weekly)).not.toHaveProperty('refused');
    for (const silent of ['eth_getTransactionCount', 'eth_getBlockByNumber'] as const) {
      const s = stand({ silent: { method: silent, times: 99 } });
      expect(await s.it.review(weekly), silent).toHaveProperty('refused', 'next.unread');
      expect(await stand({ silent: { method: silent, times: 1 } }).it.review(weekly), silent).not.toHaveProperty('refused');
      // Looking at one that is signed asks nobody to change their network. Its press does, and then it is as with the others.
      const seen = await reviewed(s);
      expect(await s.it.send(seen, []), silent).toMatchObject({ result: 'refused', code: 'next.unread' });
      expect(s.sign).not.toHaveBeenCalled();
    }
  });
  // Catches: every weekly buy and every stop refused with “the network doesn’t answer”, because nobody asked the wallet to go to it.
  it('asks the wallet to go to that network before it says that nobody answers there', async () => {
    const s = stand({ deaf: true });
    expect(await s.it.review(weekly)).not.toHaveProperty('refused');
    expect(s.went()).toBe(1);
    const waits = stand({ deaf: true });
    waits.chain.waiting = 1;
    expect(await waits.it.review(weekly)).toHaveProperty('refused', 'next.on_its_way');
  });
  // Catches: the same, in the half minute in which the first one is in a block that the service hasn’t read.
  it('and none while the newest blocks are takes longer than usual, or when one has just come in', async () => {
    const counts = stand({
      answer: (c) =>
        c.path === '/v1/plans/repeat'
          ? { ok: false, reason: 'error', status: 409, message: '', code: 'onchain_desk.still_counting' }
          : null,
    });
    expect(await counts.it.review(weekly)).toMatchObject({ refused: 'next.on_its_way', words: expect.stringContaining('half a minute') });
    // The draft names the block up to which everything has to be counted.
    expect(counts.calls.find((c) => c.path === '/v1/plans/repeat')?.body).toMatchObject({ after: 0x1a0 });
    const { plans: p, wallet: w } = EXAMPLES,
      come = stand({
        answer: (c) => (c.path === `/v1/wallets/${ME}` ? { ok: true, data: madeWallet(w.empty, { plans: [p.weekly] }) } : null),
      });
    expect(await come.it.review(weekly)).toMatchObject({
      refused: 'next.on_its_way',
      words: expect.stringContaining('has arrived and is in your list'),
    });
    // Once it stands in their list, another one is their own decision.
    come.mine.set(madeWallet(w.empty, { plans: [p.weekly] }));
    expect(await come.it.review(weekly)).not.toHaveProperty('refused');
  });
});

/** The browser's own locks, as far as the app uses them. Whoever waits for one may give up, and then never gets it. */
const locksOf = (): Locks => {
  const last = new Map<string, Promise<unknown>>();
  const request = (name: string, { ifAvailable, signal }: LockOptions, work: (lock: Lock | null) => Promise<unknown>): Promise<unknown> => {
    const [before, lock] = [last.get(name), { name, mode: 'exclusive' } as const];
    if (before && ifAvailable) return work(null);
    const gaveUp = new Promise<never>((_, reject) =>
        signal?.addEventListener('abort', () => reject(new DOMException('it waited too long', 'AbortError'))),
      ),
      mine = (before ?? Promise.resolve()).then(() => (signal?.aborted ? null : work(lock)));
    const over: Promise<unknown> = mine.then(
      () => (last.get(name) === over ? last.delete(name) : null),
      () => (last.get(name) === over ? last.delete(name) : null),
    );
    last.set(name, over);
    return before ? Promise.race([mine, gaveUp]) : mine;
  };
  return { request: request as Locks['request'] };
};
/** One browser and one network. Each tab has read for itself what the browser keeps, and the service lists what arrived. */
const isStop = (data: string): boolean => data.toLowerCase().includes((desk.contracts.stopOrder ?? 'none').slice(2).toLowerCase());
const browser = ({
  waits = true,
  lists = true,
  luck = () => 1,
  permits = false,
}: {
  waits?: boolean;
  lists?: boolean;
  luck?: () => number;
  /** Whether the service tells what the wallet allows, and takes it away when asked. */
  permits?: boolean;
} = {}) => {
  const chain = { nonce: 5, there: new Set<string>(), gas: 10n ** 18n, waiting: 0, block: 100 },
    /** The blocks with something of this wallet in them. The service counts one only once another one is on top of it, and until then goes no further. */
    theirs = new Set<number>(),
    locks = locksOf(),
    told = { begun: new Map<string, BegunView>(), away: new Set<string>() },
    came: { plans: WalletView['plans']; orders: OrderView[]; balances?: WalletView['balances'] } = { plans: [], orders: [] },
    /** The numbers under which transactions went out, over all tabs. */
    numbers: number[] = [],
    /** What waits for a yes in the wallet. */
    prompts: (() => void)[] = [];
  /** So much time goes by, and somebody says yes to what the wallet asks each half second. For tests with a clock of their own. */
  const passes = async (ms: number): Promise<void> => {
    for (let at = 0; at < ms; at += 500) {
      await vi.advanceTimersByTimeAsync(Math.min(500, ms - at));
      for (const go of prompts.splice(0)) go();
    }
    await vi.advanceTimersByTimeAsync(0);
  };
  /** What is allowed already isn't asked for again. */
  const missing = <T extends { steps: readonly Step[] }>(d: T): T =>
    !came.balances
      ? d
      : {
          ...d,
          steps: d.steps.filter((x) => !chain.there.has(`${x.to} ${x.data}`)),
        };
  const SPENDERS = [vaultRelayer, poller] as const;
  const allowed = (token: string, spender: string): bigint => {
    const start = `${token} ${approveCall(token as Address, spender as Address, 0n).callData.slice(0, 74)}`.toLowerCase();
    const last = [...chain.there].filter((x) => x.toLowerCase().startsWith(start)).at(-1);
    return last === undefined ? 0n : BigInt(`0x${last.slice(start.length)}`);
  };
  /** The wallet as it is at this moment. */
  const now = (): WalletView => ({
    ...EXAMPLES.wallet.empty,
    ...(permits
      ? {
          balances: EXAMPLES.wallet.empty.balances.map((b) => {
            const [ofOrders, ofPlans] = SPENDERS.map((spender) => allowed(b.token, spender));
            const units = b.token === USDC ? 6 : 18;
            return {
              ...b,
              allowedForOrders: ofUnits(ofOrders ?? 0n, units),
              allowedForPlans: ofUnits(ofPlans ?? 0n, units),
              orderApproval: ofOrders ? ('high' as const) : ('right' as const),
              planApproval: ofPlans ? ('high' as const) : ('right' as const),
            };
          }),
        }
      : {}),
  });
  const takesAll = (): Step[] =>
    [USDC, WETH].flatMap((token) =>
      SPENDERS.flatMap((spender) => {
        const is = allowed(token, spender);
        const step = approve(token, spender, 0n);
        return is === 0n ? [] : [{ ...step, onlyIf: { to: token, data: allowance(token, spender), result: `0x${hex(is)}` } }];
      }),
    );
  /** `on`: the locks of the browser it is open in, where that is another one. */
  const tab = (n: number, each: Each = () => undefined, on = locks) => {
    const user = box<string | null>('sam'),
      s = stand(
        {
          user,
          each,
          told,
          goings: keeper(user)<readonly Going[]>('from-wallet-goings', []),
          halts: keeper(user)<Readonly<Record<string, string>>>('from-wallet-halts', {}),
          alone: (wallet, work) => alone(on, wallet, work, waits),
          answer: (c) => {
            if (c.path.startsWith('/v1/plans/') && c.method === 'POST')
              return { ok: true, data: missing(planOf(c.body, { salt: `0x${`${n}`.repeat(64)}`, view: s.mine.read() })) };
            // Each was drafted at its own second.
            if (c.path === '/v1/orders/draft')
              return {
                ok: true,
                data: missing(draftOf({ ...c.body, validForSeconds: Number(c.body['validForSeconds']) + n }, {}, s.mine.read())),
              };
            if (c.path === `/v1/wallets/${ME}/approval`) return { ok: true, data: { steps: permits ? takesAll() : [] } };
            if (c.path === `/v1/wallets/${ME}`) {
              const counted = chain.block - (theirs.has(chain.block) ? 1 : 0),
                plans = came.plans.filter((_, at) => [...theirs][at]! <= counted);
              return {
                ok: true,
                data: {
                  ...madeWallet({ ...now(), ...(lists ? { ...came, plans } : {}) }),
                  ...upTo(counted),
                  begun: [...told.begun.values()],
                },
              };
            }
            if (c.path !== '/v1/orders') return null;
            const uid = orderUid((c.body as { order: CowOrderWire }).order, ME as Address);
            // Its answer may get lost, and it may have got there all the same.
            if (luck() < 0.2) return LOST;
            if (!came.orders.some((o) => o.uid === uid)) came.orders = [...came.orders, { ...EXAMPLES.orders.limit, uid, wallet: ME }];
            return luck() < 0.2 ? LOST : { ok: true, data: EXAMPLES.orders.limit };
          },
        },
        chain,
      );
    s.pay.mockImplementation(async (tx, _owner, number) => {
      await each();
      numbers.push(number);
      // A person looks at it first.
      if (permits) await new Promise<void>((go) => prompts.push(go));
      // The network takes one transaction of each number.
      if (number < chain.nonce) return { is: 'no', refused: 'next.wallet_failed', words: 'TEST this number is used up' };
      if (luck() < 0.1) return { is: 'lost' };
      chain.nonce += 1;
      chain.block += 1;
      enters(chain.there, tx);
      if (isAt(desk.contracts.accounts, tx.to)) theirs.add(chain.block);
      if (isAt(desk.contracts.accounts, tx.to))
        came.plans = [
          ...came.plans,
          madePlan(EXAMPLES.plans[isStop(tx.data) ? 'stop' : 'weekly'], `0x${hex(BigInt(came.plans.length + 1))}`),
        ];
      return luck() < 0.2 ? { is: 'lost' } : { is: 'sent', hash: `0x${'ab'.repeat(32)}` };
    });
    return s;
  };
  return {
    chain,
    came,
    theirs,
    told,
    tab,
    numbers,
    passes,
    now,
    listed: (is: boolean) => void (lists = is),
    all: () => came.plans.length + came.orders.length,
  };
};

describe('an order whose owner signs out before its last step', () => {
  beforeEach(() => localStorage.clear());
  /** They sign out as soon as so many transactions have gone out, and come back in the same browser or on another device. */
  const leaves = async (ask: WalletAsk, { after = 1 }: { after?: number } = {}) => {
    const b = browser(),
      s = b.tab(1),
      r = await reviewed(s, ask),
      real = s.pay.getMockImplementation()!;
    s.pay.mockImplementation(async (...tx) => {
      const paid = await real(...tx);
      if (s.pay.mock.calls.length === after) s.user.set(null);
      return paid;
    });
    expect(await s.it.send(r, [])).toMatchObject({ result: 'refused', code: 'next.other_account' });
    expect(b.all()).toBe(0);
    localStorage.clear();
    const back = b.tab(2),
      [paid] = r.permits,
      allowed =
        ask.do === 'repeat' || ask.do === 'stop'
          ? { allowedForPlans: paid!.most, planApproval: 'high' }
          : { allowedForOrders: paid!.most, orderApproval: 'high' };
    b.came.balances = EXAMPLES.wallet.empty.balances.map((x) =>
      isAt(x.token, paid!.asset === 'USDC' ? USDC : WETH) ? ({ ...x, ...allowed } as typeof x) : x,
    );
    back.mine.set({ ...EXAMPLES.wallet.empty, ...b.came });
    return { b, r, back, card: () => known(back.it.items.read()) };
  };

  // Catches: a weekly buy that is gone without a word after a sign-out, while its permission stays.
  it.each([
    ['a weekly buy', weekly],
    ['a stop', guard],
    ['one at a price', dip],
  ])('finds %s again and goes on with it once', async (_what, ask) => {
    const { b, r, back, card } = await leaves(ask);
    expect(card()).toMatchObject([
      {
        id: r.id,
        do: ask.do,
        coin: 'ETH',
        gives: r.gives,
        state: 'half way',
        may: ['go on', 'drop'],
        // A transaction places the first two, so it may be on its way without this page knowing of it.
        words: expect.stringContaining(
          ask.do === 'at price' ? 'Nothing was ordered' : 'If your wallet has a pending transaction, wait for it',
        ),
      },
    ]);
    if (ask.do === 'repeat') expect(card()[0]!.times).toMatchObject({ all: ask.times, gives: ask.give });
    if ('price' in ask) expect(card()[0]!.price).toBe(ask.price);
    // Ordering the same afresh names the one from before first.
    expect((await reviewed(back, ask)).open).toMatchObject([{ id: r.id }]);
    expect(await back.it.act(r.id, 'go on')).toEqual({ ok: true });
    // It has a new number now. Whoever still has the page of the old one open sees this one there, and not that it is gone.
    expect(card()).toMatchObject([{ was: r.id, do: ask.do }]);
    expect(card()[0]!.id).not.toBe(r.id);
    expect(b.all()).toBe(1);
    expect(b.told.away.has(r.id)).toBe(true);
    expect(await back.it.act(r.id, 'go on')).toMatchObject({ refused: 'next.gone' });
    expect(b.all()).toBe(1);
  });
  // Catches: one that can't be got rid of, or that comes back after it was put away.
  it('lets it be put away, and then it is never placed, wherever it was still open', async () => {
    const { b, r, back, card } = await leaves(weekly);
    expect(await back.it.act(r.id, 'drop')).toEqual({ ok: true });
    expect(card()).toEqual([]);
    expect(b.told.begun.size).toBe(0);
    expect(b.all()).toBe(0);
    // On another device it is still in the middle. The step that places it is asked about first.
    const other = browser(),
      s = other.tab(1),
      page = await reviewed(s, weekly),
      real = s.pay.getMockImplementation()!;
    s.pay.mockImplementation(async (...tx) => {
      other.told.begun.delete(page.id);
      other.told.away.add(page.id);
      return real(...tx);
    });
    expect(await s.it.send(page, [])).toMatchObject({ result: 'refused', code: 'next.put_away' });
    expect([other.all(), s.pay.mock.calls.length, known(s.it.items.read())]).toEqual([0, 1, []]);
  });
  // Catches: a second weekly buy, because the first one was in the network after all when its owner went on with it.
  it('orders nothing when the first one arrives after all', async () => {
    const { b, r, back } = await leaves(weekly);
    b.chain.block += 1;
    b.theirs.add(b.chain.block);
    b.came.plans = [{ ...EXAMPLES.plans.weekly, id: r.id }];
    expect(await back.it.act(r.id, 'go on')).toMatchObject({ refused: 'next.on_its_way' });
    expect(b.all()).toBe(1);
    expect(back.pay).not.toHaveBeenCalled();
  });
  // Catches: "nothing was sent" to whoever goes on with an order of which something went out before.
  it('says only that this page sent nothing more when it can’t go on', async () => {
    const { b, r, back } = await leaves(weekly);
    // The service names another order account than the wallet's own.
    Object.assign(b.came, { account: THEIRS });
    back.mine.set({ ...EXAMPLES.wallet.empty, ...b.came });
    const no = await back.it.act(r.id, 'go on');
    expect(no).toMatchObject({ words: expect.stringContaining('This page sent nothing more.') });
    expect(no).not.toHaveProperty('words', expect.stringMatching(/othing was sent/));
  });
  // Catches: one that is lost for good because its owner turned the wallet down when they went on with it.
  it('stays when the wallet is turned down, and can be gone on with again', async () => {
    const { b, r, back, card } = await leaves(weekly);
    const real = back.pay.getMockImplementation()!;
    back.pay.mockImplementationOnce(async () => ({
      is: 'no',
      refused: 'next.wallet_rejected',
      words: 'You turned it down. Nothing was sent.',
    }));
    // Something of it had gone out before they signed out.
    expect(await back.it.act(r.id, 'go on')).toMatchObject({
      refused: 'next.wallet_rejected',
      words: 'You turned it down. This page sent nothing more.',
    });
    expect(card()).toMatchObject([{ state: 'half way', may: ['go on', 'drop'] }]);
    back.pay.mockImplementation(real);
    expect(await back.it.act(card()[0]!.id, 'go on')).toEqual({ ok: true });
    expect(b.all()).toBe(1);
  });
  // Catches: "Nothing was ordered" by whoever goes on with one that another tab got placed a second ago: only this try ordered nothing.
  it('speaks only of this try where the wallet turns the new signature down', async () => {
    const { r, back } = await leaves(dip);
    back.sign.mockImplementationOnce(async () => ({ status: 'rejected' }));
    expect(await back.it.act(r.id, 'go on')).toMatchObject({
      refused: 'next.wallet_rejected',
      words: 'Rejected in your wallet. This page ordered nothing more.',
    });
  });
  // Catches: a swap from an hour ago that goes out at a price which nobody has seen.
  it('never goes on with a swap by itself', async () => {
    const { r, back, card } = await leaves(swap());
    expect(card()).toMatchObject([{ id: r.id, state: 'half way', may: ['drop'], words: expect.stringContaining('place a new one') }]);
    expect(await back.it.act(r.id, 'go on')).toMatchObject({ refused: 'next.gone' });
  });
  // Catches: an order that goes out although nobody could be told of it, and would be lost with a sign-out.
  it('starts nothing that the service doesn’t know of', async () => {
    const s = stand({ answer: (c) => (c.path.endsWith('/begun') ? { ok: false, reason: 'error', status: 503, message: '' } : null) });
    expect(await s.it.send(await reviewed(s, weekly), [])).toMatchObject({ result: 'refused' });
    expect([s.pay.mock.calls.length, known(s.it.items.read())]).toEqual([0, []]);
  });
});

describe('an order that is gone on with on another device', () => {
  beforeEach(() => localStorage.clear());
  type Tab = ReturnType<ReturnType<typeof browser>['tab']>;
  /**
   * Its page closes while the wallet is asked for the transaction that places it, or already for the permission before it. What that device kept is there again
   * when it is opened later.
   */
  const cut = async (ask: WalletAsk, at: 'permission' | 'order' = 'order') => {
    const b = browser(),
      first = b.tab(1),
      r = await reviewed(first, ask),
      real = first.pay.getMockImplementation()!;
    let says: (yes: boolean) => void = () => undefined;
    first.pay.mockImplementation(async (...tx) => {
      if (at === 'permission' || isAt(desk.contracts.accounts, tx[0].to))
        if (!(await new Promise<boolean>((go) => (says = go)))) return { is: 'no', refused: 'next.wallet_rejected', words: 'no' };
      return real(...tx);
    });
    const goes = first.it.send(r, []);
    await vi.waitFor(() => expect(first.pay).toHaveBeenCalledTimes(at === 'order' ? 2 : 1));
    const its = { ...localStorage } as Record<string, string>;
    const [paid] = r.permits;
    b.came.balances = EXAMPLES.wallet.empty.balances.map((x) =>
      at === 'order' && isAt(x.token, paid!.asset === 'USDC' ? USDC : WETH)
        ? { ...x, allowedForPlans: paid!.most, planApproval: 'high' as const }
        : x,
    );
    const sees = (s: Tab): void => s.mine.set({ ...EXAMPLES.wallet.empty, ...b.came });
    /** The other device, which knows nothing but what the service was told. */
    const other = async (what: 'go on' | 'drop'): Promise<void> => {
      localStorage.clear();
      const two = b.tab(2, undefined, locksOf());
      sees(two);
      expect(await two.it.act(r.id, what)).toEqual({
        ok: true,
        // The wallet over there may have its yes already, and nobody can call that back from here.
        ...(what === 'drop' && at === 'order' ? { words: expect.stringContaining('it can still arrive') } : {}),
      });
      expect(b.told.away.has(r.id)).toBe(true);
    };
    /** The first device once more, before it has read its list anew. */
    const opened = (): Tab => {
      localStorage.clear();
      for (const [key, value] of Object.entries(its)) localStorage.setItem(key, value);
      return b.tab(3, undefined, locksOf());
    };
    const card = (s: Tab) => known(s.it.items.read()).filter((x) => x.id === r.id);
    /** Another order of theirs changed what may be fetched. */
    const changes = (): void => {
      const token = paid!.asset === 'USDC' ? USDC : WETH;
      enters(b.chain.there, { to: token, data: approveCall(token as Address, poller as Address, 7n).callData });
      b.chain.nonce += 1;
    };
    return { b, r, first, goes, says: (yes: boolean) => says(yes), other, opened, card, changes, sees };
  };

  // Catches: two orders for one. The first device had asked for the last time, and its wallet was waiting for a yes while the second one took its place.
  it.each([
    ['a weekly buy', weekly],
    ['a stop', guard],
  ])('is kept from going on once the wallet of the first one is asked to place it: %s', async (_what, ask) => {
    const { b, r, first, goes, says, sees } = await cut(ask, 'permission');
    let on = false,
      its: Record<string, string> = { ...localStorage };
    const holds = (all: Record<string, string>): void => {
      localStorage.clear();
      for (const [key, value] of Object.entries(all)) localStorage.setItem(key, value);
    };
    holds({});
    const two: Tab = b.tab(
      2,
      // The second one asks for its place. Right before that is heard, the first one gets its permission and asks its wallet to place it.
      async () => {
        if (!on || !two.calls.at(-1)?.path.endsWith('/begun')) return;
        on = false;
        const own = { ...localStorage };
        holds(its);
        says(true);
        await vi.waitFor(() => expect(first.pay).toHaveBeenCalledTimes(2));
        its = { ...localStorage };
        holds(own);
      },
      locksOf(),
    );
    sees(two);
    expect(known(two.it.items.read())).toMatchObject([{ id: r.id, may: ['go on', 'drop'] }]);
    on = true;
    expect(await two.it.act(r.id, 'go on')).toMatchObject({
      refused: 'onchain_desk.open_elsewhere',
      words: expect.stringContaining('waiting in a wallet'),
    });
    expect(two.pay).not.toHaveBeenCalled();
    // From now on it says so before anybody presses, and offers nothing else than to put it away.
    expect(known(two.it.items.read()).filter((x) => x.id === r.id)).toMatchObject([
      { may: ['drop'], words: expect.stringContaining('still waiting in a wallet') },
    ]);
    holds(its);
    says(true);
    expect(await goes).toMatchObject({ result: 'accepted' });
    expect(b.all()).toBe(1);
  });
  // Catches: an entry that was gone on with or put away elsewhere and is still offered here.
  it.each([
    ['a weekly buy', weekly],
    ['a stop', guard],
  ])('leaves the first one when it is pressed there: %s', async (_what, ask) => {
    for (const what of ['go on', 'drop'] as const) {
      localStorage.clear();
      const early = what === 'go on',
        { b, r, other, opened, card } = await cut(ask, early ? 'permission' : 'order');
      await other(what);
      const back = opened();
      expect(card(back)).toMatchObject([early ? { state: 'half way', may: ['go on', 'drop'] } : { state: 'unsure', may: ['go on'] }]);
      expect(await back.it.act(r.id, 'go on'), what).toMatchObject({ refused: 'next.put_away' });
      expect([b.all(), back.pay.mock.calls.length, card(back)]).toEqual([what === 'go on' ? 1 : 0, 0, []]);
      expect(JSON.stringify({ ...localStorage })).not.toContain(r.id);
    }
  });
  // Catches: the old entry beside the new one, for as long as nobody presses it.
  it('leaves the list of the first one by itself, also where its permission is another one by now', async () => {
    for (const changed of [false, true]) {
      localStorage.clear();
      const { b, other, opened, card, changes } = await cut(weekly, 'permission');
      await other('go on');
      if (changed) changes();
      const back = opened();
      expect(card(back)).toHaveLength(1);
      await back.reads();
      await vi.waitFor(() => expect(card(back)).toEqual([]));
      expect([b.all(), back.pay.mock.calls.length]).toEqual([1, 0]);
    }
  });
  // Catches: an entry that leaves because the list didn't name it, though nobody went on with it.
  it('stays where the service doesn’t say that it was put away', async () => {
    const { b, r, opened, card } = await cut(weekly),
      kept = b.told.begun.get(r.id)!;
    b.told.begun.clear();
    const back = opened();
    expect(card(back)).toHaveLength(1);
    await back.reads();
    await vi.waitFor(() => expect(b.told.begun.get(r.id)).toMatchObject({ kind: kept.kind }));
    expect(card(back)).toHaveLength(1);
    expect(await back.it.act(r.id, 'go on')).toEqual({ ok: true });
    expect(b.all()).toBe(1);
  });
  // Catches: "nothing was ordered" about one whose transaction is still pending.
  it('stays in the list while what went out of it can still arrive', async () => {
    const { b, r, other, opened, card } = await cut(weekly);
    await other('drop');
    const back = opened();
    expect(card(back)).toHaveLength(1);
    b.chain.waiting = 1;
    await back.reads();
    await vi.waitFor(() => expect(back.calls.filter((c) => c.path.endsWith('/begun'))).toHaveLength(1));
    expect(await back.it.act(r.id, 'go on')).toMatchObject({ ok: true, words: expect.stringContaining('No response yet') });
    expect([back.pay.mock.calls.length, card(back).length]).toEqual([0, 1]);
    b.chain.waiting = 0;
    await back.reads();
    await vi.waitFor(() => expect(card(back)).toEqual([]));
  });
  // Catches: an order that goes on without the service knowing of it.
  it('waits while the service can’t be asked', async () => {
    const s = stand({
      answer: (c, nth) => (c.path.endsWith('/begun') && nth > 1 ? { ok: false, reason: 'error', status: 503, message: '' } : null),
    });
    expect(await s.it.send(await reviewed(s, weekly), [])).toMatchObject({ result: 'refused' });
    expect(s.pay).toHaveBeenCalledTimes(1);
    expect(known(s.it.items.read())).toMatchObject([{ state: 'half way', may: ['go on', 'drop'] }]);
  });
  // Catches: one that says "getting ready" for good because its permission is another one by now, and that nobody can remove.
  it('can be put away where its permission doesn’t fit any more', async () => {
    const { b, r, opened, card, changes } = await cut(weekly);
    changes();
    const back = opened();
    expect(await back.it.act(r.id, 'go on')).toMatchObject({ refused: 'next.order_old' });
    expect(card(back)).toMatchObject([{ state: 'half way', may: ['go on', 'drop'] }]);
    expect(await back.it.act(r.id, 'drop')).toMatchObject({ ok: true });
    expect([b.all(), back.pay.mock.calls.length, card(back)]).toEqual([0, 0, []]);
  });
  /** What happens on another device meanwhile: nothing that a browser keeps gets from one to the other. */
  const elsewhere = async (does: () => Promise<unknown>): Promise<void> => {
    const here = { ...localStorage } as Record<string, string>;
    localStorage.clear();
    await does();
    localStorage.clear();
    for (const [key, value] of Object.entries(here)) localStorage.setItem(key, value);
  };
  /** Begun by a page from before the service wrote down that a wallet is asked to place it. Then nothing but the look at the network is left. */
  const unmarked = async (...of: Parameters<typeof cut>) => {
    const c = await cut(...of);
    unmark(c);
    return c;
  };
  const unmark = ({ b }: Awaited<ReturnType<typeof cut>>): void => {
    for (const [id, one] of b.told.begun) b.told.begun.set(id, { ...one, open: false });
  };
  /** Another device goes on with it, and once so far something happens on the first one. */
  const goesOnAs = async (
    { b, r, sees }: Awaited<ReturnType<typeof cut>>,
    isAt: (s: Tab) => boolean,
    happens: () => Promise<unknown>,
    id = r.id,
  ) => {
    let isOver = false;
    localStorage.clear();
    const s: Tab = b.tab(
      4,
      async () => {
        if (isOver || !isAt(s)) return;
        isOver = true;
        await elsewhere(happens);
      },
      locksOf(),
    );
    sees(s);
    const said = await s.it.act(id, 'go on');
    expect(isOver).toBe(true);
    return { s, said };
  };
  // Catches: two orders for one, because two devices went on with it at the same moment and the service told each that it had put the old one away.
  it.each([
    ['a weekly buy', weekly],
    ['a stop', guard],
  ])('goes on once, however many devices do that at the same moment: %s', async (_what, ask) => {
    const c = await unmarked(ask),
      { s, said } = await goesOnAs(
        c,
        (one) => one.calls.at(-1)?.path.endsWith('/begun') === true,
        () => c.other('go on'),
      );
    expect(said).toMatchObject({ refused: 'next.put_away' });
    expect([c.b.all(), s.pay.mock.calls.length, known(s.goings.read())]).toEqual([1, 0, []]);
  });
  const CAME = { refused: 'next.on_its_way', words: expect.stringContaining('has arrived and is in your list') };
  const WAITS = { refused: 'next.on_its_way', words: expect.stringContaining('may be this order') };
  // Catches: a second order, because the first one stood in front of the wallet of the other device while it was put away here, and went in after all.
  it.each([
    ['is there', CAME],
    ['is still pending', WAITS],
  ])('looks once more for the old one before the new one goes out: it %s', async (how, no) => {
    const c = await unmarked(weekly),
      { b, r, goes, says } = c;
    const { s, said } = await goesOnAs(
      c,
      () => b.told.away.has(r.id),
      async () => {
        if (how !== 'is there') return void (b.chain.waiting = 1);
        says(true);
        await goes;
        expect(b.all()).toBe(1);
      },
    );
    expect(said).toMatchObject(no);
    expect(s.pay).not.toHaveBeenCalled();
    if (how === 'is there') return expect(known(s.goings.read())).toEqual([]);
    // It never got in, and what it was going to do is done once.
    b.chain.waiting = 0;
    const [its] = known(s.it.items.read()).filter((x) => x.may.includes('go on'));
    expect(await s.it.act(its!.id, 'go on')).toEqual({ ok: true });
    expect(b.all()).toBe(1);
  });
  // Catches: a second order, because its owner went on twice, and only the last one before was looked for: the very first one arrived in between.
  it.each([
    ['right before the last look', false],
    ['and it took the number of the new one', true],
  ])('looks for all that came before it, on any device: %s', async (_when, isReplaced) => {
    const c = await unmarked(weekly),
      { b, r, goes, says } = c;
    localStorage.clear();
    const between = b.tab(3, undefined, locksOf());
    c.sees(between);
    between.pay.mockImplementationOnce(async () => ({ is: 'no', refused: 'next.wallet_rejected', words: 'You turned it down.' }));
    expect(await between.it.act(r.id, 'go on')).toMatchObject({ refused: 'next.wallet_rejected' });
    unmark(c);
    const [second] = b.told.begun.values(),
      arrives = async () => {
        says(true);
        await goes;
      };
    expect(second).toMatchObject({ before: [r.id] });
    if (!isReplaced) {
      const { s, said } = await goesOnAs(c, () => b.told.away.has(second!.id), arrives, second!.id);
      expect(said).toMatchObject(CAME);
      expect([b.all(), s.pay.mock.calls.length, known(s.goings.read())]).toEqual([1, 0, []]);
      return;
    }
    localStorage.clear();
    const s = b.tab(4, undefined, locksOf());
    c.sees(s);
    s.pay.mockImplementation(async () => {
      await elsewhere(arrives);
      return { is: 'no', refused: 'wallet.replaced', words: 'Another one went in instead. Do it again if you still want it.' };
    });
    expect(await s.it.act(second!.id, 'go on')).toMatchObject(CAME);
    expect([b.all(), known(s.goings.read())]).toEqual([1, []]);
  });
  // Catches: "nothing was ordered here" beside the old one, which went in or still waits, because yet another device has its place already.
  it.each([
    ['is there', CAME],
    ['is still pending', WAITS],
  ])('says what became of the old one where another device has its place: it %s', async (how, no) => {
    const c = await unmarked(weekly),
      { b, r, goes, says } = c;
    const { s, said } = await goesOnAs(
      c,
      (one) => one.calls.at(-1)?.path.endsWith('/begun') === true,
      async () => {
        b.told.begun.delete(r.id);
        b.told.away.add(r.id);
        if (how !== 'is there') return void (b.chain.waiting = 1);
        says(true);
        await goes;
      },
    );
    expect(said).toMatchObject(no);
    expect([s.pay.mock.calls.length, known(s.goings.read())]).toEqual([0, []]);
  });
  // Catches: "Another transaction went in instead. Do it again if you still want it" where that other one was the old one of the same order.
  it('hears that the old one is there where that took its number', async () => {
    const c = await unmarked(weekly),
      { b, r, goes, says } = c;
    localStorage.clear();
    const s = b.tab(4, undefined, locksOf());
    c.sees(s);
    s.pay.mockImplementation(async () => {
      await elsewhere(async () => {
        says(true);
        await goes;
      });
      return {
        is: 'no',
        refused: 'wallet.replaced',
        words: 'Another one went in instead. Nothing of this one left. Do it again if you still want it.',
      };
    });
    expect(await s.it.act(r.id, 'go on')).toMatchObject(CAME);
    expect([b.all(), known(s.goings.read())]).toEqual([1, []]);
  });
  // Catches: an entry that stays on a page which was open all the while.
  it('leaves the first one too where its page is still open', async () => {
    const { b, first, goes, says, other, card } = await cut(weekly, 'permission');
    await other('go on');
    says(true);
    expect(await goes).toMatchObject({ result: 'refused' });
    expect(b.all()).toBe(1);
    await first.reads();
    await vi.waitFor(() => expect(card(first)).toEqual([]));
  });
});

describe('a transaction that never arrives', () => {
  beforeEach(() => localStorage.clear());
  // Catches: a page that waits without an end and never says that nothing comes any more.
  it('is said to be gone, and goes out again under the same number', async () => {
    const s = stand(),
      r = await reviewed(s, weekly);
    s.pay.mockImplementationOnce(async () => ((s.chain.lost = true), { is: 'sent', hash: `0x${'cd'.repeat(32)}` }));
    expect(await s.it.send(r, [])).toMatchObject({ result: 'refused', code: 'next.never_arrived', item: r.id });
    expect(known(s.it.items.read())).toMatchObject([{ id: r.id, state: 'half way', may: ['go on', 'drop'] }]);
    s.chain.lost = false;
    expect(await s.it.act(r.id, 'go on')).toEqual({ ok: true });
    const numbers = s.pay.mock.calls.map(([, , nonce]) => nonce);
    expect(numbers[0]).toBe(numbers[1]);
  });
  // Catches: "Nothing was sent" after a permission went out and its fee was paid.
  it('says that this page sent nothing more once something was', async () => {
    const no = { is: 'no', refused: 'next.wallet_rejected', words: 'Rejected in your wallet. Nothing was sent.' } as const;
    for (const before of [0, 1]) {
      localStorage.clear();
      const s = stand(),
        r = await reviewed(s, weekly),
        real = s.pay.getMockImplementation()!;
      s.pay.mockImplementation(async (...tx) => (s.pay.mock.calls.length > before ? no : real(...tx)));
      expect(await s.it.send(r, [])).toMatchObject({
        words: `Rejected in your wallet. ${before ? 'This page sent nothing more' : 'Nothing was sent'}.`,
      });
    }
  });
  // Catches: "nothing left your wallet" beside a permission that did, because the wallet says it in other words than this page knows.
  it('and that holds in all the words that a wallet has for it', async () => {
    const every = [
      'frozen',
      'freeze_unread',
      'sign_in_again',
      'changed',
      'off',
      'over_day',
      'limit_unread',
      'refused',
      'chain',
      'down',
    ] as const;
    for (const why of every) {
      localStorage.clear();
      const s = stand(),
        r = await reviewed(s, weekly),
        real = s.pay.getMockImplementation()!,
        no = { is: 'no', refused: `wallet.${why}`, words: payWords(why) } as const;
      s.pay.mockImplementation(async (...tx) => (s.pay.mock.calls.length > 1 ? no : real(...tx)));
      const said = await s.it.send(r, []);
      expect(said).toMatchObject({ result: 'refused', code: `wallet.${why}` });
      expect('words' in said && said.words, why).not.toMatch(/nothing (left|was)/i);
      if (why !== 'frozen') expect(said).toMatchObject({ words: expect.stringMatching(/this page sent nothing more/i) });
    }
  });
  // Catches: one that waits forever for a number which another transaction has used up.
  it('is said to be replaced when another one has its number, and then it takes a new one', async () => {
    let made = 0;
    const s = stand({
        // Each draft has its own number.
        answer: (c) =>
          c.path === '/v1/plans/repeat' ? { ok: true, data: planOf(c.body, { salt: `0x${`${(made += 1)}`.repeat(64)}` }) } : null,
      }),
      r = await reviewed(s, weekly);
    s.pay.mockImplementationOnce(async () => ((s.chain.lost = true), (s.chain.nonce += 1), { is: 'sent', hash: `0x${'cd'.repeat(32)}` }));
    expect(await s.it.send(r, [])).toMatchObject({ result: 'refused', code: 'next.replaced' });
    // Nothing of it went out, so nothing of it is left.
    expect(known(s.it.items.read())).toEqual([]);
    s.chain.lost = false;
    expect(await s.it.send(await reviewed(s, weekly), [])).toMatchObject({ result: 'accepted' });
    const numbers = s.pay.mock.calls.map(([, , nonce]) => nonce);
    expect(numbers[1]).toBe(numbers[0]! + 1);
  });
  // Catches: "it is gone" about one that only waits longer than usual, or where nobody answered.
  it('is not said to be gone while the network still has it, or while nobody answers', async () => {
    const s = stand();
    s.pay.mockImplementationOnce(async () => ((s.chain.waiting = 1), { is: 'sent', hash: `0x${'cd'.repeat(32)}` }));
    expect(await s.it.send(await reviewed(s, weekly), [])).toMatchObject({ result: 'unanswered' });
    expect(s.pay).toHaveBeenCalledTimes(1);
  });
});

describe('a transaction of the wallet we make that never arrives', () => {
  beforeEach(() => localStorage.clear());
  const HASH = `0x${'cd'.repeat(32)}`;
  /** Our service handed it in, so it never says that it is gone. Each time it is asked it hands it in once more. */
  const made = ({ comesBack = false } = {}) => {
    let times = 0,
      /** The network has it again a few questions after our service handed it in. */
      comes: { to: string; data: string; after: number } | null = null;
    const s: ReturnType<typeof stand> = stand({
      quiet: true,
      each: () => {
        if (!comes || (comes.after -= 1) > 0) return;
        [s.chain.lost, s.chain.nonce] = [false, s.chain.nonce + 1];
        enters(s.chain.there, comes);
        comes = null;
      },
      ours:
        () =>
        async ({ to, data }) => {
          times += 1;
          if (comesBack) comes = { to, data, after: 4 };
          return { ...NOT_SAID, waits: { to: desk.contracts.composable, since: 1, until: 300_001 } };
        },
    });
    return { s, times: () => times };
  };
  const loses = (s: ReturnType<typeof stand>, how: Partial<(typeof s)['chain']> = { lost: true }) =>
    s.pay.mockImplementationOnce(async () => (Object.assign(s.chain, how), { is: 'sent', hash: HASH }));
  // Catches: "Getting ready" for minutes about something that the network doesn't have (#20806).
  it('is said to be gone after half a minute, and goes out again under the same number', async () => {
    const { s } = made(),
      r = await reviewed(s, weekly),
      before = s.waited();
    loses(s);
    expect(await s.it.send(r, [])).toMatchObject({ result: 'refused', code: 'next.never_arrived', item: r.id });
    const waited = s.waited() - before;
    expect(waited).toBeGreaterThanOrEqual(25_000);
    expect(waited).toBeLessThanOrEqual(45_000);
    expect(s.pay).toHaveBeenCalledTimes(1);
    expect(known(s.it.items.read())).toMatchObject([{ id: r.id, state: 'half way', may: ['go on', 'drop'] }]);
    s.chain.lost = false;
    expect(await s.it.act(r.id, 'go on')).toEqual({ ok: true });
    const numbers = s.pay.mock.calls.map(([, , nonce]) => nonce);
    expect(numbers[1]).toBe(numbers[0]);
  });
  // Catches: the order itself under a second number, where the first one comes back. Then both would count.
  it('keeps its number also where it is the one that places the order', async () => {
    const { s } = made(),
      r = await reviewed(s, weekly),
      real = s.pay.getMockImplementation()!;
    s.pay.mockImplementation(async (tx, ...rest) =>
      isAt(desk.contracts.accounts, tx.to) ? ((s.chain.lost = true), { is: 'sent', hash: HASH }) : real(tx, ...rest),
    );
    expect(await s.it.send(r, [])).toMatchObject({ result: 'refused', code: 'next.never_arrived', item: r.id });
    expect(known(s.it.items.read())).toMatchObject([{ id: r.id, state: 'unsure', may: ['go on'] }]);
    s.pay.mockImplementation(real);
    s.chain.lost = false;
    expect(await s.it.act(r.id, 'go on')).toEqual({ ok: true });
    const numbers = s.pay.mock.calls.filter(([tx]) => isAt(desk.contracts.accounts, tx.to)).map(([, , n]) => n);
    expect(numbers).toEqual([numbers[0], numbers[0]]);
  });
  // Catches: "it is gone" in the very moment in which our service hands it in again.
  it('is not said to be gone when our service brings it back', async () => {
    const { s, times } = made({ comesBack: true });
    loses(s);
    expect(await s.it.send(await reviewed(s, weekly), [])).toMatchObject({ result: 'accepted' });
    expect(times()).toBe(1);
  });
  it('is not said to be gone while the network has it', async () => {
    const { s, times } = made();
    loses(s, { waiting: 1 });
    expect(await s.it.send(await reviewed(s, weekly), [])).toMatchObject({ result: 'unanswered' });
    expect([s.pay.mock.calls.length, times()]).toEqual([1, 0]);
  });
});

describe('a transaction whose block can still be taken back', () => {
  beforeEach(() => localStorage.clear());
  /** The network turns down what places the order. */
  const turned = async () => {
    const s = stand(),
      r = await reviewed(s, weekly);
    const real = s.pay.getMockImplementation()!;
    s.pay.mockImplementation(async (tx, ...rest) => {
      if (!isAt(desk.contracts.accounts, tx.to)) return real(tx, ...rest);
      [s.chain.down, s.chain.young] = [true, 3];
      s.chain.nonce += 1;
      return { is: 'sent', hash: `0x${'cd'.repeat(32)}` };
    });
    expect(await s.it.send(r, [])).toMatchObject({ result: 'refused', code: 'next.not_final', item: r.id });
    s.pay.mockImplementation(real);
    return { s, r, numbers: () => s.pay.mock.calls.filter(([tx]) => isAt(desk.contracts.accounts, tx.to)).map(([, , n]) => n) };
  };
  // Catches: two orders for one. What was turned down went out again under another number, then its block was taken back, and both counted.
  it('is asked about under its own number and hash until it is certain, and counts when it goes in after all', async () => {
    const { s, r, numbers } = await turned();
    expect(known(s.it.items.read())).toMatchObject([{ id: r.id, state: 'unsure', may: ['go on'] }]);
    expect(await s.it.act(r.id, 'go on')).toMatchObject({ refused: 'next.not_final' });
    s.chain.down = false;
    expect(await s.it.act(r.id, 'go on')).toEqual({ ok: true });
    expect(numbers()).toHaveLength(1);
  });
  it('goes out again under the same number when nobody has it any more', async () => {
    const { s, r, numbers } = await turned();
    [s.chain.down, s.chain.lost, s.chain.nonce] = [false, true, s.chain.nonce - 1];
    expect(await s.it.act(r.id, 'go on')).toMatchObject({ refused: 'next.never_arrived' });
    s.chain.lost = false;
    expect(await s.it.act(r.id, 'go on')).toEqual({ ok: true });
    expect(numbers()[1]).toBe(numbers()[0]);
  });
  it('gets a new number once it was turned down for good', async () => {
    const { s, r, numbers } = await turned();
    s.chain.young = 0;
    expect(await s.it.act(r.id, 'go on')).toMatchObject({ refused: 'next.reverted' });
    s.chain.down = false;
    expect(await s.it.act(r.id, 'go on')).toEqual({ ok: true });
    expect(numbers()[1]).toBe(numbers()[0]! + 1);
  });
  // Catches: a new number for an order whose first one was used by another transaction, in a block that is taken back afterwards.
  it('keeps its number while the one that went in instead of it isn’t there for good', async () => {
    const s = stand(),
      r = await reviewed(s, weekly),
      real = s.pay.getMockImplementation()!;
    s.pay.mockImplementation(async (tx, ...rest) => {
      if (!isAt(desk.contracts.accounts, tx.to)) return real(tx, ...rest);
      [s.chain.lost, s.chain.young] = [true, 1];
      s.chain.nonce += 1;
      return { is: 'sent', hash: `0x${'cd'.repeat(32)}` };
    });
    expect(await s.it.send(r, [])).toMatchObject({ result: 'unanswered', item: r.id });
    expect(await s.it.act(r.id, 'go on')).toMatchObject({ ok: true, words: expect.stringContaining('No response yet') });
    expect(s.pay).toHaveBeenCalledTimes(2);
    s.chain.young = 0;
    expect(await s.it.act(r.id, 'go on')).toMatchObject({ refused: 'next.replaced' });
  });
});

describe('a transaction that goes in while it is looked for', () => {
  beforeEach(() => localStorage.clear());
  type Fate = 'goes in' | 'another one takes its number';
  /**
   * The wallet's answer to one transaction is lost, and it waits outside of the blocks. Then they go on in a page that was opened anew, and it goes in, or
   * another one takes its number, right before the `at`th thing that this page asks. `away`: by then they had put it away on another device. A wallet sends
   * nothing under a number that is used up.
   */
  const story = async (of: string, at: number, { away = false, fate = 'goes in' as Fate } = {}) => {
    localStorage.clear();
    const s = stand(),
      r = await reviewed(s, weekly),
      real = s.pay.getMockImplementation()!;
    let out: { to: string; data: string } | null = null,
      n = 0;
    s.pay.mockImplementation(async (sent, owner, count) => {
      if (!isAt(of, sent.to)) return real(sent, owner, count);
      [out, s.chain.waiting] = [sent, 1];
      return { is: 'lost' };
    });
    expect(await s.it.send(r, [])).toMatchObject({ result: 'unanswered', item: r.id });
    const after = stand(
        {
          goings: s.goings,
          answer: (c) =>
            away && c.path === `/v1/wallets/${ME}/begun`
              ? { ok: false, reason: 'error', status: 409, message: '', code: 'onchain_desk.put_away' }
              : null,
          each: () => {
            n += 1;
            if (n !== at || !out) return;
            [s.chain.waiting, s.chain.nonce] = [0, s.chain.nonce + 1];
            if (fate === 'goes in') s.chain.there.add(`${out.to} ${out.data}`);
          },
        },
        s.chain,
      ),
      pays = after.pay.getMockImplementation()!;
    after.pay.mockImplementation(async (sent, owner, count) =>
      count < s.chain.nonce
        ? { is: 'no', refused: 'next.wallet_failed', words: 'Your wallet didn’t send it. Nothing was sent.' }
        : pays(sent, owner, count),
    );
    const said = await after.it.act(r.id, 'go on');
    return { said, r, s, after, asked: n };
  };
  const MOMENTS = Array.from({ length: 30 }, (_, i) => i + 1);

  // Catches: "nothing was ordered here", "This page sent nothing more" or "Nothing was sent" about what has just gone in, and a card that is gone with it.
  it.each([
    ['the order', desk.contracts.accounts, false],
    ['the order, put away elsewhere', desk.contracts.accounts, true],
    ['its permission', USDC, false],
  ])('never hears that nothing went out: %s, at every moment', async (_what, of, away) => {
    let allTried = false;
    for (const at of MOMENTS) {
      const { said, r, s, after, asked } = await story(of, at, { away });
      // Past the last thing that is asked, or past the second try: from there on the page only waits for it.
      allTried = asked < at || after.pay.mock.calls.length > 0;
      if (asked < at) break;
      expect(said, `${at}`).toMatchObject({ ok: true });
      expect(JSON.stringify(said), `${at}`).not.toMatch(/nothing/i);
      expect(known(s.goings.read()), `${at}`).toMatchObject([{ id: r.id }]);
      // Asked once more, it is found there. Nothing goes out a second time.
      if (!away && 'words' in said) expect(await after.it.act(r.id, 'go on'), `${at}`).toMatchObject({ ok: true });
      const all = [...s.chain.there].filter((x) => isAt(desk.contracts.accounts, x.slice(0, 42)));
      expect(all, `${at}`).toHaveLength(1);
    }
    expect(allTried).toBe(true);
  });
  // Catches: "Nothing was sent" about the one before, which the network had forgotten and which goes in while the wallet, or our service, says no to a second.
  it.each(['the wallet says no', 'it was put away elsewhere'])('hears no such thing about one that comes back: %s', async (how) => {
    const s = stand(),
      r = await reviewed(s, weekly),
      real = s.pay.getMockImplementation()!;
    let out: { to: string; data: string } | null = null;
    s.pay.mockImplementation(async (...tx) => {
      if (!isAt(desk.contracts.accounts, tx[0].to)) return real(...tx);
      out = tx[0];
      return { is: 'lost' };
    });
    expect(await s.it.send(r, [])).toMatchObject({ result: 'unanswered', item: r.id });
    const comes = (): void => {
      s.chain.there.add(`${out!.to} ${out!.data}`);
      s.chain.nonce += 1;
    };
    const after = stand(
      {
        goings: s.goings,
        answer: (c) => {
          if (how === 'the wallet says no' || c.path !== `/v1/wallets/${ME}/begun`) return null;
          comes();
          return { ok: false, reason: 'error', status: 409, message: '', code: 'onchain_desk.put_away' };
        },
      },
      s.chain,
    );
    after.pay.mockImplementation(async () => {
      comes();
      return { is: 'no', refused: 'next.wallet_rejected', words: 'Rejected in your wallet. Nothing was sent.' };
    });
    const said = await after.it.act(r.id, 'go on');
    expect(said).toMatchObject({ ok: true, words: expect.stringContaining('No response yet') });
    expect(known(s.goings.read())).toMatchObject([{ id: r.id }]);
  });
  // Catches: a signed order beside a transaction that can still go in. It takes no number, so it takes the place of nothing.
  it('lets a transaction take the number of the one before, and no signed order leave beside it', async () => {
    const chain = { nonce: 5, there: new Set<string>(), gas: 10n ** 18n, waiting: 1 };
    const s = stand({ quiet: true, gives: 5 }, chain);
    expect(await s.it.review(swap())).toMatchObject({
      refused: 'next.on_its_way',
      words: expect.stringContaining('send anything else from that wallet'),
    });
    expect(await s.it.review(weekly)).not.toHaveProperty('refused');
  });
  // Catches: the same, where the other one came only after the review, while the permission went out.
  it('holds a signed order back until nothing else can go in, and keeps it where that doesn’t end', async () => {
    for (const ends of [true, false]) {
      localStorage.clear();
      let since = -Infinity;
      const s = stand({
          each: () => {
            since += 1;
            // Once the page has heard that its permission is in.
            if (since === 2) s.chain.waiting = 1;
            if (since === 14 && ends) s.chain.waiting = 0;
          },
        }),
        r = await reviewed(s, swap()),
        real = s.pay.getMockImplementation()!;
      s.pay.mockImplementation(async (...tx) => {
        const paid = await real(...tx);
        since = 0;
        return paid;
      });
      const said = await s.it.send(r, []);
      if (ends) expect([said.result, orders(s).length, s.chain.waiting]).toEqual(['accepted', 1, 0]);
      else {
        expect([said, orders(s).length]).toMatchObject([{ result: 'refused', code: 'next.on_its_way', item: r.id }, 0]);
        expect(known(s.it.items.read())).toMatchObject([{ id: r.id, may: ['go on', 'drop'] }]);
      }
    }
  });
  // Catches: a card that never goes away, because a used number alone is taken for the order.
  it('hears that nothing was ordered once another one has its number for good', async () => {
    for (const at of [1, 2]) {
      const { said, r, s, after } = await story(desk.contracts.accounts, at, { away: true, fate: 'another one takes its number' });
      // Right between two readings nobody can tell yet, and then the next press does.
      expect('refused' in said ? said : await after.it.act(r.id, 'go on')).toMatchObject({ refused: 'next.put_away' });
      expect(known(s.goings.read())).toEqual([]);
    }
  });
});

describe('two tabs of one browser', () => {
  beforeEach(() => localStorage.clear());

  // Catches: two weekly buys, two stops or two swaps, because each tab only knew what it had sent itself.
  it.each([
    ['a weekly buy', weekly],
    ['a stop', guard],
    ['a swap', swap()],
    ['one at a price', dip],
  ])('order %s once, though both were reviewed before', async (_what, ask) => {
    for (const lists of [true, false]) {
      localStorage.clear();
      const b = browser({ lists }),
        [one, two] = [b.tab(1), b.tab(2)],
        [first, second] = [await reviewed(one, ask), await reviewed(two, ask)];
      expect([first.open, second.open]).toEqual([[], []]);
      const said = await Promise.all([one.it.send(first, []), two.it.send(second, [])]);
      expect(said).toEqual([
        { result: 'accepted', item: first.id },
        { result: 'refused', code: 'next.on_its_way', words: expect.stringContaining('has arrived and is in your list') },
      ]);
      expect(b.all()).toBe(1);
      expect([two.sign.mock.calls.length, two.pay.mock.calls.length]).toEqual([0, 0]);
      // It stands in their list now, so another one is their own decision.
      if (lists) b.chain.block += 1;
      if (lists) two.mine.set(madeWallet({ ...EXAMPLES.wallet.empty, ...b.came }));
      expect(known(two.it.items.read())).not.toEqual([]);
      await reviewed(two, ask);
    }
  });
  // Catches: the same from a phone and a laptop, which share no browser: only the service and the network know of both.
  it('or two devices', async () => {
    for (const ask of [weekly, guard, swap(), dip]) {
      const b = browser(),
        [phone, laptop] = [b.tab(1), b.tab(2)],
        [first, second] = [await reviewed(phone, ask), await reviewed(laptop, ask)];
      await phone.it.send(first, []);
      localStorage.clear();
      expect(await laptop.it.send(second, []), ask.do).toMatchObject({ result: 'refused', code: 'next.on_its_way' });
      expect(b.all()).toBe(1);
      // Still in no block, or in one that isn't counted: nobody can say what it is.
      const other = browser({ lists: false }),
        page = other.tab(1),
        seen = await reviewed(page, ask);
      other.chain.waiting = 1;
      expect(await page.it.send(seen, []), ask.do).toMatchObject({ result: 'refused', words: expect.stringContaining('still pending') });
      expect(other.all()).toBe(0);
    }
    const counts = stand({
      answer: (c) => (c.path === `/v1/wallets/${ME}` ? { ok: true, data: { ...EXAMPLES.wallet.empty, ...upTo(behind) } } : null),
    });
    let behind = 0x1a0;
    const seen = await reviewed(counts, weekly);
    behind = 0x19f;
    expect(await counts.it.send(seen, [])).toMatchObject({ result: 'refused', words: expect.stringContaining('half a minute') });
    expect(counts.pay).not.toHaveBeenCalled();
  });
  // Catches: an order without an answer that is forgotten, because another tab wrote down what it knew without looking.
  it('forget nothing that the other one wrote down', async () => {
    const b = browser({ lists: false }),
      [one, two] = [b.tab(1), b.tab(2)],
      first = await reviewed(two, swap());
    await two.it.send(first, []);
    const third = await reviewed(one, guard);
    expect(await one.it.send(third, [])).toMatchObject({ result: 'accepted' });
    // The other one was told to the service before it went out, so it is known here too, though this tab hasn't looked at what that one wrote down.
    expect(new Map(known(two.it.items.read()).map((x) => [x.id, x.state]))).toEqual(
      new Map([
        [first.id, 'waits'],
        [third.id, 'getting ready'],
      ]),
    );
    b.came.orders = b.came.orders.filter((o) => o.uid === first.id);
    b.listed(true);
    await two.reads();
    expect(JSON.stringify({ ...localStorage })).toContain(third.id);
    expect(JSON.stringify({ ...localStorage })).not.toContain(first.id);
  });
  // Catches: two transactions that want the same number, and a press that does nothing without a word.
  it('take turns with one wallet, and say so', async () => {
    const b = browser({ waits: false }),
      [one, two] = [b.tab(1), b.tab(2)],
      [first, second] = [await reviewed(one, weekly), await reviewed(two, guard)];
    let sent: ((paid: Paid) => void) | undefined;
    one.pay.mockImplementationOnce(() => new Promise((go) => (sent = go)));
    const goes = one.it.send(first, []);
    await vi.waitFor(() => expect(one.pay).toHaveBeenCalled());
    const busy = { words: expect.stringContaining('another tab') };
    expect(await two.it.send(second, [])).toMatchObject({ result: 'refused', code: 'next.busy', ...busy });
    expect(await two.it.bringBack([])).toMatchObject({ refused: 'next.busy', ...busy });
    expect(two.pay).not.toHaveBeenCalled();
    // In the tab itself it is the same as ever.
    expect(await one.it.allow('nothing')).toMatchObject({
      refused: 'next.busy',
      words: expect.stringContaining('an earlier request open'),
    });
    sent?.({ is: 'no', refused: 'next.wallet_rejected', words: 'no' });
    await goes;
    expect(await two.it.send(second, [])).toMatchObject({ result: 'accepted' });
  });
});

describe('a tab that sleeps in the middle of an order', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });
  afterEach(() => void vi.useRealTimers());

  /** This browser has no room left for anything new. */
  const full = (): (() => void) => {
    const real = localStorage,
      refuses = () => {
        throw new DOMException('TEST it is full', 'QuotaExceededError');
      };
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => real.getItem(key),
      removeItem: (key: string) => real.removeItem(key),
      setItem: refuses,
    });
    return () => void vi.stubGlobal('localStorage', real);
  };
  /** One tab has its permission before the wallet and says nothing more. */
  async function asleep(ask: WalletAsk = weekly) {
    const b = browser(),
      [one, two] = [b.tab(1), b.tab(2)],
      first = await reviewed(one, ask);
    let wakes: ((paid: Paid) => void) | undefined;
    one.pay.mockImplementationOnce(() => new Promise((go) => (wakes = go)));
    const goes = one.it.send(first, []);
    await vi.waitFor(() => expect(one.pay).toHaveBeenCalled());
    return { b, one, two, first, goes, wakes: (paid: Paid) => wakes?.(paid) };
  }

  // Catches: "take everything away" that is told to wait for a tab nobody finds, and an order that goes out behind it once that tab wakes up.
  it('keeps nobody from ending something, and sends nothing more after that', async () => {
    for (const ask of [weekly, guard, dip]) {
      localStorage.clear();
      const { b, one, two, first, goes, wakes } = await asleep(ask),
        ends = two.it.allow('nothing');
      await vi.advanceTimersByTimeAsync(5_900);
      expect(await Promise.race([ends, 'waits'])).toBe('waits');
      await vi.advanceTimersByTimeAsync(200);
      expect(await ends).toEqual({ ok: true });
      const [permission] = one.pay.mock.calls[0]!;
      b.chain.there.add(`${permission.to} ${permission.data}`);
      b.chain.block += 1;
      b.chain.nonce += 1;
      wakes({ is: 'sent', hash: `0x${'ab'.repeat(32)}` });
      expect(await goes, ask.do).toMatchObject({ result: 'refused', code: 'next.halted', item: first.id });
      expect([one.pay.mock.calls.length, b.all()]).toEqual([1, 0]);
      // It is still there, to be gone on with or put away.
      const [x] = known(one.it.items.read());
      expect(x).toMatchObject({ id: first.id, may: ['go on', 'drop'] });
      expect(await one.it.act(first.id, 'go on')).toEqual({ ok: true });
      expect(b.all()).toBe(1);
    }
  });
  // Catches: a stop that a sign-out wipes out of the browser, so that the sleeping tab knows nothing of it and places the order.
  it.each([
    ['only in the other tab', false],
    ['in both, and in again', true],
  ])('sends nothing more after a sign-out %s, whatever was cleared with it', async (_what, both) => {
    for (const stops of [true, false])
      for (const ask of [weekly, guard, dip]) {
        localStorage.clear();
        const b = browser(),
          two = b.tab(2);
        let [ready, wakes] = [false, null as (() => void) | null];
        // It sleeps at the very first question, before anything of its order is written down in this browser.
        const one = b.tab(1, () => (ready && !wakes ? new Promise<void>((go) => (wakes = go)) : undefined)),
          first = await reviewed(one, ask);
        ready = true;
        const goes = one.it.send(first, []);
        await vi.waitFor(() => expect(wakes).not.toBeNull());
        if (stops) {
          const ends = two.it.allow('nothing');
          await vi.advanceTimersByTimeAsync(6_100);
          expect(await ends).toEqual({ ok: true });
        }
        for (const s of both ? [two, one] : [two]) s.user.set(null);
        sweep(null);
        expect(JSON.stringify({ ...localStorage })).not.toContain('from-wallet');
        if (both) for (const s of [two, one]) s.user.set('sam');
        (wakes as (() => void) | null)?.();
        expect(await goes, ask.do).toMatchObject({ result: 'refused', code: both ? 'next.other_account' : 'next.halted' });
        expect([one.pay, one.sign].map((x) => x.mock.calls.length)).toEqual([0, 0]);
        expect([orders(one).length, b.all()]).toEqual([0, 0]);
      }
  });
  // Catches: "done" about everything that was taken away, while the sleeping tab could never read that it was, and orders once it wakes up.
  it('is said to be there where this browser takes no word for it any more, and nothing is changed', async () => {
    for (const ask of [weekly, guard, dip]) {
      localStorage.clear();
      const { one, two, goes, wakes } = await asleep(ask);
      const opens = full();
      const ends = two.it.allow('nothing');
      await vi.advanceTimersByTimeAsync(6_100);
      expect(await ends, ask.do).toMatchObject({ refused: 'next.other_tab_asleep' });
      expect(two.pay).not.toHaveBeenCalled();
      // Whoever does as they were told has nobody in the way any more.
      wakes({ is: 'no', refused: 'next.wallet_rejected', words: 'TEST no' });
      expect(await goes).toMatchObject({ result: 'refused' });
      expect(await two.it.allow('nothing')).toEqual({ ok: true });
      expect(one.pay).toHaveBeenCalledTimes(1);
      opens();
    }
  });
  it('isn’t begun where this browser takes no word for it, because no other tab could stop it', async () => {
    for (const ask of [weekly, guard, dip]) {
      localStorage.clear();
      const one = browser().tab(1),
        r = await reviewed(one, ask);
      const opens = full();
      for (let n = 0; n < 2; n += 1) expect(await one.it.send(r, []), ask.do).toMatchObject({ result: 'refused', code: 'next.no_room' });
      expect([one.pay, one.sign].map((x) => x.mock.calls.length)).toEqual([0, 0]);
      opens();
    }
  });
  // Catches: an order that comes back into the browser after its owner signed out and in, because the wallet said no to its last transaction only then.
  it('leaves nothing of an order behind whose owner signed out and in before the wallet answered', async () => {
    for (const ask of [weekly, guard]) {
      localStorage.clear();
      const one = browser().tab(1),
        r = await reviewed(one, ask);
      let asked = 0;
      const real = one.pay.getMockImplementation()!;
      one.pay.mockImplementation(async (...tx) => {
        asked += 1;
        if (asked < r.permits.length + 1) return real(...tx);
        one.user.set(null);
        sweep(null);
        one.user.set('sam');
        return { is: 'no', refused: 'next.wallet_rejected', words: 'TEST no' };
      });
      expect(await one.it.send(r, []), ask.do).toMatchObject({ result: 'refused' });
      expect(asked).toBe(r.permits.length + 1);
      expect(localStorage.getItem('intafaced.next.sam.from-wallet-goings') ?? '[]').toBe('[]');
    }
  });
  // Catches: the second of two transactions put before whoever signed out and in again after the first.
  it('goes no further with anything else either once its person has changed', async () => {
    for (const leaves of [true, false]) {
      localStorage.clear();
      const b = browser({ permits: true }),
        one = b.tab(1),
        real = one.pay.getMockImplementation()!;
      enters(b.chain.there, approve(USDC, vaultRelayer, 500_000_000n));
      enters(b.chain.there, approve(WETH, vaultRelayer, 10n ** 18n));
      one.mine.set(b.now());
      one.pay.mockImplementationOnce(async (...tx) => {
        const paid = await real(...tx);
        if (leaves) for (const is of [null, 'sam']) one.user.set(is);
        return paid;
      });
      const ends = one.it.allow('nothing');
      await b.passes(2_000);
      expect(await ends).toMatchObject(leaves ? { refused: 'next.other_account' } : { ok: true });
      expect(b.numbers).toEqual(leaves ? [5] : [5, 6]);
    }
  });
  // Catches: two tabs that both take something away past the sleeping one, and give their transactions the same number.
  it('lets two others end something one after the other', async () => {
    const b = browser({ permits: true }),
      [one, two, three] = [b.tab(1), b.tab(2), b.tab(3)],
      first = await reviewed(one, weekly);
    let wakes: (() => void) | undefined;
    one.pay.mockImplementationOnce(
      () => new Promise((go) => (wakes = () => go({ is: 'no', refused: 'next.wallet_rejected', words: 'no' }))),
    );
    const goes = one.it.send(first, []);
    await vi.waitFor(() => expect(one.pay).toHaveBeenCalled());
    enters(b.chain.there, approve(USDC, vaultRelayer, 500_000_000n));
    enters(b.chain.there, approve(WETH, vaultRelayer, 10n ** 18n));
    for (const s of [two, three]) s.mine.set(b.now());
    const both = Promise.all([two.it.allow('nothing'), three.it.allow('nothing')]);
    await b.passes(9_000);
    expect(await both).toContainEqual({ ok: true });
    expect(b.numbers).toEqual([5, 6]);
    // One that sleeps while it ends something keeps nobody from ending the rest either.
    enters(b.chain.there, approve(USDC, vaultRelayer, 400_000_000n));
    enters(b.chain.there, approve(WETH, vaultRelayer, 10n ** 17n));
    for (const s of [two, three]) s.mine.set(b.now());
    two.pay.mockImplementationOnce(() => new Promise(() => undefined));
    void two.it.allow('nothing');
    await b.passes(6_100);
    const past = three.it.allow('nothing');
    await b.passes(14_000);
    expect(await past).toEqual({ ok: true });
    wakes?.();
    expect(await goes).toMatchObject({ result: 'refused' });
  });
  // Catches: "this went no further" about an order that is on the network, which the person would then place once more.
  it('says that it is ordered when the last transaction was with the wallet already', async () => {
    for (const ask of [weekly, guard]) {
      localStorage.clear();
      const b = browser(),
        [one, two] = [b.tab(1), b.tab(2)],
        first = await reviewed(one, ask);
      const real = one.pay.getMockImplementation()!;
      let wakes: (() => void) | undefined;
      one.pay.mockImplementation(async (...tx) => {
        if (isAt(desk.contracts.accounts, tx[0].to)) await new Promise<void>((go) => (wakes = go));
        return real(...tx);
      });
      const goes = one.it.send(first, []);
      await vi.waitFor(() => expect(one.pay).toHaveBeenCalledTimes(2));
      const ends = two.it.allow('nothing');
      await vi.advanceTimersByTimeAsync(6_100);
      expect(await ends).toEqual({ ok: true });
      wakes?.();
      expect(await goes, ask.do).toEqual({ result: 'accepted', item: first.id });
      expect(b.all()).toBe(1);
    }
  });
  // Catches: an order, or more of a permission, that goes out while another tab is in the middle of one.
  it('is waited for by whatever orders or allows something', async () => {
    const { two, goes, wakes } = await asleep(),
      second = await reviewed(two, guard),
      sends = two.it.send(second, []);
    await vi.advanceTimersByTimeAsync(6_100);
    expect(await sends).toMatchObject({ result: 'refused', code: 'next.busy' });
    for (const press of [() => two.it.raise('x', '1'), () => two.it.bringBack([])]) {
      const goesOn = press();
      await vi.advanceTimersByTimeAsync(6_100);
      expect(await goesOn).toMatchObject({ refused: 'next.busy' });
    }
    expect(two.pay).not.toHaveBeenCalled();
    wakes({ is: 'no', refused: 'next.wallet_rejected', words: 'no' });
    expect(await goes).toMatchObject({ code: 'next.wallet_rejected' });
  });
  // Catches: a card that can't be put away, although that touches neither the wallet nor the network, and an order that goes out although it was put away.
  it('keeps no card from being put away, and what was put away is never ordered', async () => {
    for (const ask of [dip, swap(), weekly, guard]) {
      localStorage.clear();
      const { b, one, two, first, goes, wakes } = await asleep(ask);
      expect(await two.it.act(first.id, 'drop')).toEqual({ ok: true });
      expect(known(two.it.items.read())).toEqual([]);
      const [permission] = one.pay.mock.calls[0]!;
      b.chain.there.add(`${permission.to} ${permission.data}`);
      b.chain.block += 1;
      b.chain.nonce += 1;
      wakes({ is: 'sent', hash: `0x${'ab'.repeat(32)}` });
      expect(await goes, ask.do).toMatchObject({ result: 'refused', code: 'next.put_away' });
      expect([b.all(), one.pay.mock.calls.length]).toEqual([0, 1]);
      expect([known(one.it.items.read()), known(two.it.items.read())]).toEqual([[], []]);
    }
  });
  // Catches: an order on its way that is put away, and that nobody warns of when it is ordered again.
  it('and once what makes the order has gone out, it can’t be put away', async () => {
    const b = browser(),
      [one, two] = [b.tab(1), b.tab(2)],
      first = await reviewed(one, weekly),
      real = one.pay.getMockImplementation()!;
    let wakes: (() => void) | undefined;
    one.pay.mockImplementation(async (...tx) => {
      if (isAt(desk.contracts.accounts, tx[0].to)) await new Promise<void>((go) => (wakes = go));
      return real(...tx);
    });
    const goes = one.it.send(first, []);
    await vi.waitFor(() => expect(one.pay).toHaveBeenCalledTimes(2));
    expect(await two.it.act(first.id, 'drop')).toMatchObject({ refused: 'next.gone' });
    wakes?.();
    expect(await goes).toEqual({ result: 'accepted', item: first.id });
    expect(b.all()).toBe(1);
  });
});

describe('a network that rests between its blocks', () => {
  // Catches: "on its way" about nothing, for as long as nobody else sends anything: the service counts a block only once there is another one on top.
  it.each([
    ['a weekly buy', weekly, guard],
    ['a stop', guard, weekly],
  ])('takes %s at once when nothing of theirs is in the newest block', async (_what, ask, other) => {
    localStorage.clear();
    const b = browser(),
      [one, another] = [b.tab(1), b.tab(2)];
    expect(await one.it.send(await reviewed(one, ask), [])).toMatchObject({ result: 'accepted' });
    localStorage.clear();
    // It stands in the newest block now. A second one, from another device, waits until that is counted.
    expect(await another.it.send(await reviewed(another, other), [])).toMatchObject({
      code: 'next.on_its_way',
      words: expect.stringContaining('half a minute'),
    });
    b.chain.block += 1;
    // Then it stands in their list. The network goes on resting.
    another.mine.set(madeWallet({ ...EXAMPLES.wallet.empty, ...b.came }));
    expect(await another.it.send(await reviewed(another, other), [])).toMatchObject({ result: 'accepted' });
    expect(b.all()).toBe(2);
  });
  // Catches: a second order, because the service had read another block of the same height, from before the network put this one in its place.
  it('has one block of each height, and an answer about another one is none', async () => {
    let says: Pick<WalletView, 'countedTo' | 'countedHash'> = upTo(0x1a0);
    const s = stand({
        answer: (c) => (c.path === `/v1/wallets/${ME}` ? { ok: true, data: { ...EXAMPLES.wallet.empty, ...says } } : null),
        knows: () => 0x1a5,
      }),
      sends = async () => s.it.send(await reviewed(s, weekly), []);
    for (const other of [upTo(0x1a0, 1), upTo(0x1a5, 1), upTo(0x19f)]) {
      says = other;
      expect(await sends(), JSON.stringify(other)).toMatchObject({
        code: 'next.on_its_way',
        words: expect.stringContaining('half a minute'),
      });
    }
    expect(s.pay).not.toHaveBeenCalled();
    // The service is a few blocks further, and the network has the very same one there.
    says = upTo(0x1a5);
    expect(await sends()).toMatchObject({ result: 'accepted' });
  });
});

describe('a wallet whose own node is behind ours', () => {
  // Catches: "on its way" for good about nothing, because our service was always one block further than the wallet's node when it was asked.
  it('orders as soon as that node has a block that an answer went up to, and not before', async () => {
    const start = 0x1a0;
    let [asked, behind] = [0, 1];
    const s = stand({
      // With every look both go on by a block. The node knows none that comes after its own newest one.
      answer: (c) =>
        c.path === `/v1/wallets/${ME}` ? { ok: true, data: { ...EXAMPLES.wallet.empty, ...upTo(start + behind + (asked += 1)) } } : null,
      knows: () => start + asked,
    });
    expect(await s.it.send(await reviewed(s, weekly), [])).toMatchObject({ result: 'accepted' });
    [asked, behind] = [0, 100];
    localStorage.clear();
    expect(await s.it.send(await reviewed(s, guard), [])).toMatchObject({ code: 'next.on_its_way' });
  });
});

describe('the first press on a page that has just been opened', () => {
  // Catches: "can't be reached" about a service that is well, while its answer is on the way.
  it('waits for what is takes longer than usual, and goes on', async () => {
    for (const ask of [weekly, guard, swap(), dip]) {
      let waited = 0;
      const s = stand({
        each: () => void ((waited += 1) === 3 && s.mine.set(EXAMPLES.wallet.empty)),
      });
      s.mine.set(null);
      expect(known(s.it.now.read())).toMatchObject({ reading: true, off: null });
      expect(await s.it.send(await reviewed(s, ask), []), ask.do).toMatchObject({ result: 'accepted' });
    }
  });
  it('says so when that takes too long, and what is true when nobody answers or somebody else is here', async () => {
    const slow = stand();
    slow.mine.set(null);
    expect(await slow.it.review(weekly)).toMatchObject({
      refused: 'next.still_reading',
      words: expect.stringContaining('takes longer than usual'),
    });
    expect(slow.calls).toEqual([]);
    const away = stand();
    away.mine.set(null);
    away.away.set(true);
    expect(await away.it.review(weekly)).toMatchObject({ refused: 'next.from_wallet_away' });
    const left = stand({ each: () => (left.user.set('kim'), left.mine.set(EXAMPLES.wallet.empty)) });
    left.mine.set(null);
    expect(await left.it.review(weekly)).toMatchObject({ refused: 'next.other_account' });
    expect(left.calls).toEqual([]);
  });
});

describe('what is said of it', () => {
  const now = EXAMPLES.now * 1000,
    all = (v: WalletView) => itemsOf(desk, v, now),
    of = (v: WalletView, id: string) => all(v).find((x) => x.id === id);
  // Catches: “traded” or “stopped” before the chain says so for good.
  it('never says traded for good, stopped or missed before that is so', () => {
    const { orders: o, plans: p, wallet: w } = EXAMPLES;
    expect(of(w.running, o.limit.uid)).toMatchObject({
      do: 'at price',
      state: 'waits',
      price: '1800',
      side: 'buy',
      coin: 'ETH',
      may: ['stop'],
      stopping: 'signature',
    });
    expect(of(w.running, p.stop.id)).toMatchObject({
      do: 'stop',
      state: 'waits',
      price: '1800',
      side: 'sell',
      may: ['stop'],
      stopping: 'transaction',
    });
    expect(of(w.running, p.weekly.id)).toMatchObject({
      do: 'repeat',
      state: 'runs',
      got: { asset: 'ETH', amount: '0.04991' },
      times: { done: 1, all: 12 },
    });
    expect(of(w.ended, o.filledNow.uid)).toMatchObject({ state: 'traded', final: false });
    expect(of(w.ended, o.filled.uid)).toMatchObject({ state: 'traded', final: true });
    // It was called back, and somebody who had it could still trade it.
    expect(of(w.ended, o.cancelled.uid)).toMatchObject({ state: 'stopping', final: false, may: ['rule out'] });
    // Only the network's clock says that its time is over. This one may be ahead of it.
    const ahead = (more: Partial<OrderView>) =>
      itemsOf(desk, { ...w.ended, orders: [{ ...o.cancelled, ...more }], plans: [] }, (o.cancelled.validTo + 60) * 1000)[0];
    expect(ahead({})).toMatchObject({ state: 'stopping', final: false, may: ['rule out'] });
    expect(ahead({ mayStillTrade: false })).toMatchObject({ state: 'stopping', final: false, may: [] });
    // Ruled out, and nobody has looked up yet whether it traded before that.
    const unread = 'It can’t trade any more. Whether it traded before you stopped it is still being looked up.';
    expect(ahead({ mayStillTrade: false, note: unread })).toMatchObject({
      state: 'stopping',
      final: false,
      words: unread,
    });
    // Nobody can say about this one, and that is what it says.
    expect(ahead({ state: 'cancelling', note: 'It may be trading at this moment. Only the chain can tell.' })).toMatchObject({
      may: ['rule out'],
      words: 'It may be filling right now. Only the network can tell.',
    });
    // It sold, so there is nothing to stop, and until its amounts are read it says that they are still to come.
    expect(of(w.ended, p.stopSold.id)).toMatchObject({ state: 'traded', final: false, may: [], got: { amount: '1788.41' } });
    const uncounted = { ...p.stopSold, parts: p.stopSold.parts.map((x) => ({ ...x, fill: null })) };
    expect(of({ ...w.ended, plans: [uncounted] }, uncounted.id)).toMatchObject({
      state: 'traded',
      may: [],
      got: null,
      words: expect.stringContaining('still reading the amount received'),
    });
    // What they could still do something about stands before what only has to settle.
    expect(all({ ...w.ended, orders: [o.filledNow, o.cancelled], plans: [] }).map((x) => x.state)).toEqual(['stopping', 'traded']);
    // Both cancellations are in the same snapshot. Only one is in a final block.
    expect(of(w.ended, p.weeklyEndedNow.id)).toMatchObject({ state: 'stopping', final: false, may: [] });
    expect(of(w.ended, p.weeklyEnded.id)).toMatchObject({ state: 'stopped', final: true, may: [] });
    const end = { ...o.cancelled, mayStillTrade: false },
      ends = { ...w.ended, orders: [{ ...end, settled: false }], plans: [{ ...p.weeklyEnded, settled: false }] };
    expect(all(ends).map((x) => [x.state, x.final])).toEqual([
      ['stopping', false],
      ['stopping', false],
    ]);
    const sure = { ...ends, orders: [{ ...end, settled: true }], plans: [{ ...p.weeklyEnded, settled: true }] };
    expect(all(sure).map((x) => [x.state, x.final])).toEqual([
      ['stopped', true],
      ['stopped', true],
    ]);
  });
  // Catches: “it didn’t trade” about an order whose signature is out, with its money called free and no way to end it.
  it('says of one that was turned down that it can still trade, why its money counts, and how that ends', () => {
    const { orders: o, wallet: w } = EXAMPLES,
      one = (more: Partial<OrderView>) => all({ ...w.running, plans: [], orders: [{ ...o.refusedNow, ...more }] })[0]!;
    const may = one({});
    expect(may).toMatchObject({ state: 'stopping', final: false, may: ['rule out'], stopping: 'transaction' });
    expect(may.turnedDown).toBe(true);
    expect(all({ ...w.running, plans: [], orders: [o.cancelled] })[0]!.turnedDown).toBeUndefined();
    expect(may.words).toContain('rejected it: this coin isn’t supported. It has your signature');
    // One that nobody here knows is shown as it came.
    const why = (note: string | null) => one({ note }).words;
    expect(why('CoW refused it: InsufficientValidTo')).toContain('rejected it: it was about to expire. It has your signature');
    expect(why('CoW refused it: UnsupportedToken: 0x00')).toContain('rejected it: this coin isn’t supported. It has your signature');
    expect(why('CoW refused it: SomethingNew')).toContain('rejected it (“SomethingNew”). It has your signature');
    expect(why(null)).toContain('rejected it. It has your signature');
    expect(may.words).toContain('its amount stays reserved. Cancel it on the network');
    const soon = one({ mayStillTrade: false });
    expect(soon).toMatchObject({
      state: 'refused',
      final: false,
      may: [],
      words: expect.stringContaining('In about 15 minutes it is certain'),
    });
    const over = one({ mayStillTrade: false, settled: true });
    expect(over).toMatchObject({
      state: 'refused',
      final: true,
      may: [],
      words: expect.stringContaining('Not filled. Your money'),
    });
  });
  // Catches: a repeated order that money is still taken for, shown as over and with nothing to press; and one said to be done while it can go on.
  it('lets a repeated order be stopped for as long as money can be taken for it', () => {
    const { plans: p, wallet: w } = EXAMPLES,
      one = (more: Partial<typeof p.weeklyEnded>) => all({ ...w.running, orders: [], plans: [{ ...p.weeklyEnded, ...more }] })[0]!,
      note = 'You cancelled it on the chain, so nothing more of it can trade. CoW can still fetch its money into your order account.';
    expect(one({ canStop: true, note })).toMatchObject({
      state: 'stopping',
      final: false,
      may: ['stop'],
      words: expect.stringContaining('Cancel it here'),
    });
    expect(one({ canStop: false })).toMatchObject({ state: 'stopped', final: true, may: [] });
    const last = one({ state: 'settling', settled: false, canStop: true, note: 'It traded, but not in a final block yet.' });
    expect(last).toMatchObject({ state: 'runs', final: false, may: ['stop'], words: expect.stringContaining('still reverse a fill') });
  });
  // Catches: somebody who thinks that a stop protects them, or that a weekly buy goes on, while the wallet has nothing left for it.
  it('says of everything that waits what keeps it from trading, and puts that first', () => {
    const { plans: p, orders: o, wallet: w } = EXAMPLES,
      left = (more: Partial<WalletView['balances'][number]>): WalletView => ({
        ...w.running,
        balances: w.running.balances.map((b) => ({ ...b, ...more })),
      });
    expect(all(w.running).some((x) => x.stuck)).toBe(false);
    const empty = left({ wallet: '0' });
    expect(all(empty).filter((x) => x.stuck).length).toBe(3);
    expect(all(empty).at(-1)?.stuck).toBeUndefined();
    expect(of(empty, p.stop.id)).toMatchObject({ state: 'waits', stuck: { is: 'money', has: '0', needs: '1' } });
    expect(of(empty, p.weekly.id)).toMatchObject({ state: 'runs', stuck: { is: 'money', needs: '100' } });
    expect(of(empty, o.limit.uid)).toMatchObject({ stuck: { is: 'money', needs: '900' } });
    expect(of(left({ allowedForPlans: '0', allowedForOrders: '0' }), p.stop.id)).toMatchObject({ stuck: { is: 'permission', has: '0' } });
    // Its money lies ready already.
    const ready = { ...empty, plans: [{ ...p.stop, parts: p.stop.parts.map((x) => ({ ...x, funded: true })) }] };
    expect(of(ready, p.stop.id)?.stuck).toBeUndefined();
  });
  // Catches: a trade turned round, an hour made up where nobody has read one, or a pair without dollars told as if it had a price in them (#21397).
  it('tells each trade as what left and what came in, and says when only once that is known', () => {
    const { some } = EXAMPLES.trades,
      told = tradesOf(desk, some);
    expect(told.list).toMatchObject([
      { side: 'buy', coin: 'ETH', gives: { asset: 'USDC', amount: '500' }, got: { asset: 'ETH', amount: '0.249803' } },
      { id: some.trades[1]!.uid, at: some.trades[1]!.at! * 1000, transaction: some.trades[1]!.transaction },
      { at: null, gives: { amount: '100' } },
    ]);
    // and what we put in, where that is kept
    expect(told.given?.map(({ asset, amount }) => `${amount} ${asset}`)).toEqual(['10000 USDC', '5 ETH', '1 ETH']);
    expect(told.given?.[0]!.at).toBe(some.given[0]!.at * 1000);
    expect([tradesOf(desk, { ...some, given: null }).given, 'given' in tradesOf(desk, EXAMPLES.trades.none)]).toEqual([null, false]);
    const [one] = some.trades,
      turned = { ...one!, sellToken: WETH, buyToken: USDC, sold: '0.2', bought: '400' };
    expect(tradesOf(desk, { ...some, trades: [turned, { ...one!, buyToken: USDC }], more: true })).toMatchObject({
      list: [{ side: 'sell', coin: 'ETH', gives: { asset: 'ETH', amount: '0.2' }, got: { asset: 'USDC', amount: '400' } }],
      more: true,
    });
  });
  // Catches: a warning of the service that nobody gets to read.
  it('loses none of the sentences the service says about an order or a wallet', () => {
    const { plans: p, orders: o, wallet: w } = EXAMPLES,
      plan = (note: string) => all({ ...w.running, orders: [], plans: [{ ...p.stop, note }] })[0]!,
      order = (some: Partial<OrderView>) => all({ ...w.running, plans: [], orders: [{ ...o.limit, ...some }] })[0]!;
    for (const [note, says] of [
      ['Your order account no longer lets CoW take the money, so this order cannot trade. Stop it here to end it for good.', 'can’t fill'],
      ['The money that was fetched for this order is no longer there, or not all of it, so it cannot trade.', 'is missing'],
      ['CoW fetches no more money for this order. Whatever waits in your order account can still trade.', 'uses no more money'],
      [
        'You cancelled it on the chain, so nothing more of it can trade. CoW can still fetch its money into your order account.',
        'Cancel it here',
      ],
    ] as const) {
      expect(plan(note)).toMatchObject({ stuck: { is: 'other' }, words: expect.stringContaining(says) });
      expect(plan(note).words).not.toMatch(/CoW|chain/);
    }
    expect(plan('We cannot tell yet whether it traded. Do not place it again before we have caught up.')).toMatchObject({
      state: 'unsure',
      final: false,
    });
    // One that nobody knew when this was written.
    expect(plan('TEST something about WETH').words).toBe('TEST something about ETH');
    expect(order({ note: 'TEST something else' }).words).toBe('TEST something else');
    expect(order({ state: 'stored', note: "CoW's order book did not answer. Trying again." }).words).toContain(
      'Not sent to the order book yet',
    );
    expect(order({ state: 'stored', note: 'You froze your account, so this order waits here and is not handed over.' }).words).toContain(
      'Your account is frozen',
    );
    expect(order({ state: 'refused', note: 'CoW refused it: TooMuch' }).words).toContain('(“TooMuch”)');
    const s = stand({
      view: {
        ...w.running,
        notes: ['0.5 WETH were sold from your order account by an order we cannot name. Transaction 0xab.', 'TEST a third thing'],
        elsewhere: [{ id: `0x${'33'.repeat(32)}`, handler: null, transaction: null }],
        balances: w.running.balances.map((b, i) => (i ? { ...b, account: '0.25', home: 'order' as const } : b)),
      },
    });
    const notes = known(s.it.now.read()).notes!;
    expect(notes).toHaveLength(4);
    expect(notes[0]).toContain('0.5 ETH');
    expect(notes[1]).toBe('TEST a third thing');
    expect(notes[2]).toContain('Another app');
    expect(notes[3]).toContain('0.25 ETH is reserved for an active order');
  });
  // Catches: a stop that somebody relies on and that sells nothing, while the page says that it waits.
  it('says that a stop has no price young enough to go by, and afterwards from when to when that was', () => {
    const { running } = EXAMPLES.wallet,
      of = (note: string | null) => {
        const s = stand({ view: { ...running, plans: running.plans.map((p) => (p.kind === 'stop' ? { ...p, note } : p)) } });
        return { said: note, notes: known(s.it.now.read()).notes ?? [], stop: known(s.it.items.read()).find((x) => x.do === 'stop')! };
      };
    const old = of(
      'There is no price now that is new enough to go by, so this stop cannot sell, however far the market falls. It works again by itself with the next price.',
    );
    expect(old.stop).toMatchObject({ state: 'waits', stuck: { is: 'other' }, words: expect.stringContaining('sells nothing') });
    expect(old.notes).toEqual([expect.stringMatching(/^Your stop can’t sell right now/)]);
    const two = stand({
      view: {
        ...running,
        plans: running.plans.flatMap((p) =>
          p.kind === 'stop'
            ? [
                { ...p, note: old.said },
                { ...p, id: `0x${'44'.repeat(32)}` },
              ]
            : [p],
        ),
      },
    });
    // Catches: the orders still listed while the wallet can't be read, but the line that says they sell nothing gone (seen on a walk of #20878).
    const [line, both] = [known(two.it.now.read()).notes, two.mine.read()];
    expect(known(two.it.items.read()).filter((x) => x.do === 'stop')).toHaveLength(2);
    two.away.set(true);
    two.mine.set(null);
    expect(known(two.it.items.read()).filter((x) => x.do === 'stop')).toHaveLength(2);
    expect(known(two.it.now.read()).notes).toEqual(line);
    // Another wallet's page never has them.
    two.address.set(`0x${'77'.repeat(20)}`);
    expect(known(two.it.now.read()).notes).toEqual([]);
    two.address.set(ME);
    two.mine.set(both);
    // Both go by the same two prices. One whose own sentence names something else can't sell either.
    expect(known(two.it.now.read()).notes).toEqual([expect.stringMatching(/^Your stops can’t sell right now/)]);
    // Whatever else is in its way comes behind it, and neither hides the other.
    const short = of(
      `${old.said} CoW Protocol may take 1 WETH, and your running orders need 2. The last parts cannot trade. Set the approval right below your balances, or stop an order.`,
    );
    expect(short.stop).toMatchObject({
      stuck: { is: 'other' },
      words: expect.stringMatching(/^Its price feed is out of date.*Your permission doesn’t cover/),
    });
    expect(short.notes).toEqual([expect.stringMatching(/^Your stop can’t sell right now/)]);
    // Catches: "It works again by itself" over a stop whose money is missing too.
    expect(old.stop.words).toContain('It resumes as soon as');
    expect(short.stop.words).not.toMatch(/resumes|ends as soon/);
    const poor = itemsOf(
      desk,
      {
        ...running,
        plans: running.plans.flatMap((p) => (p.kind === 'stop' ? [{ ...p, note: old.said }] : [])),
        balances: running.balances.map((b) => ({ ...b, wallet: '0' })),
      },
      Date.now(),
    )[0]!;
    expect(poor.stuck).toMatchObject({ is: 'money', has: '0' });
    expect(poor.words).toContain('sells nothing');
    expect(poor.words).not.toMatch(/resumes|ends as soon/);
    // Catches: "That ends by itself" above the list, over stops that lack money or permission too (#20878). Only the own page of each was right.
    const above = (more: Partial<WalletView['balances'][number]>, ...sells: { sellPerPart?: string; note?: string }[]) =>
      known(
        stand({
          view: {
            ...running,
            plans: running.plans.flatMap((p) =>
              p.kind === 'stop' ? sells.map((x, i) => ({ ...p, note: old.said, id: `0x${String(i + 1).repeat(64)}`, ...x })) : [],
            ),
            balances: running.balances.map((b) => ({ ...b, ...more })),
          },
        }).it.now.read(),
      ).notes![0]!;
    expect(old.notes[0]).toContain('That ends as soon as');
    expect(above({}, {}, {})).toContain('That ends as soon as');
    for (const none of [{ wallet: '0' }, { allowedForPlans: '0' }])
      for (const stops of [[{}], [{}, {}]]) {
        expect(above(none, ...stops)).toContain('A new price alone won’t fix that');
        expect(above(none, ...stops)).not.toMatch(/resumes|ends as soon/);
      }
    expect(short.notes[0]).not.toMatch(/resumes|ends as soon/);
    const some = above({ wallet: '1', allowedForPlans: '5' }, { sellPerPart: '1' }, { sellPerPart: '4' });
    expect(some).toMatch(/^Your stops can’t sell right now.*fixes only 1 of them/);
    expect(some).not.toMatch(/resumes|ends as soon/);
    const again = of(
      'This stop works again. From 2026-12-30 09:12 UTC to 2026-12-30 11:03 UTC there was no price new enough to go by, so it could not sell.',
    );
    const minute = (when: string) => timeWords(Date.parse(when), { hour: '2-digit', minute: '2-digit' });
    expect(again.stop.stuck).toBeUndefined();
    expect(again.stop.words).toContain('Active again');
    for (const text of [again.stop.words, again.notes[0]])
      for (const when of ['2026-12-30T09:12Z', '2026-12-30T11:03Z']) expect(text).toContain(minute(when));
    expect(again.notes).toHaveLength(1);
    // One that lacks something else says only that, and isn't among those that work again.
    expect(above({}, { note: again.said! }, { note: 'The wallet holds only 0 WETH now, so the next part cannot trade.' })).toMatch(
      /^1 of your 2 stops is active again/,
    );
    // Over midnight both days are said, within one day only once.
    expect(again.stop.words!.match(/30 Dec|Dec 30/g)).toHaveLength(1);
    expect(of(null)).toMatchObject({ notes: [], stop: { words: null } });
    // Each of several times is said, by the clock of whoever reads it.
    const twice = of(
      'This stop works again. From 2026-12-30 01:00 UTC to 2026-12-30 02:05 UTC and from 2026-12-30 09:12 UTC to 2026-12-30 11:03 UTC there was no price new enough to go by, so it could not sell.',
    );
    for (const text of [twice.stop.words, twice.notes[0]]) {
      for (const when of ['01:00Z', '02:05Z', '09:12Z', '11:03Z']) expect(text).toContain(minute(`2026-12-30T${when}`));
      expect(text).not.toContain('UTC');
    }
  });
  // Catches: “all is right” for two orders that live on the same money, and money of a running order offered as free.
  it('says when orders share too little money, and offers only what no order needs', () => {
    const { running } = EXAMPLES.wallet,
      of = (more: Partial<WalletView['balances'][number]>, plans = running.plans) => {
        const s = stand({
          view: { ...running, plans, balances: running.balances.map((b) => (b.token === USDC ? { ...b, ...more } : b)) },
        });
        return { notes: known(s.it.now.read()).notes ?? [], aside: known(s.it.aside.read()) };
      },
      short = { wallet: '50', neededForOrders: '900', neededForPlans: '1000', planApproval: 'short', orderApproval: 'short' } as const;
    expect(of({}).notes).toEqual([]);
    expect(of(short).notes).toEqual([expect.stringContaining('need $1,900 in total. Your wallet holds $50')]);
    // More is allowed than all of them need. That puts no money into the wallet.
    expect(of({ ...short, planApproval: 'high', orderApproval: 'shared' }).notes).toEqual([expect.stringContaining('holds $50')]);
    expect(of({ ...short, wallet: '1900' }).notes).toEqual([]);
    const partly = of({ home: 'free', account: '150', free: '50' });
    expect(partly.aside).toEqual([{ asset: 'USDC', amount: '50' }]);
    expect(partly.notes).toEqual([expect.stringContaining('$100 is reserved for an active order')]);
  });
  // Catches: an order that ends together with money that comes home, by the rule of the service, and the page doesn't know it.
  it('knows every order that ends when money is brought back', () => {
    const { running } = EXAMPLES.wallet,
      { plans } = EXAMPLES,
      ends = (allowedFromAccount: string, all: WalletView['plans']) =>
        known(
          stand({
            view: {
              ...running,
              plans: all,
              balances: running.balances.map((b) =>
                b.token === USDC ? { ...b, home: 'free' as const, account: '50', free: '50', allowedFromAccount } : b,
              ),
            },
          }).it.aside.read(),
        )[0]!.ends;
    // The weekly buy goes on by itself. Only where its money can't be taken any more does it end with this. The stop sells another coin.
    expect(ends('1000000', [plans.weekly, plans.stop])).toBeUndefined();
    expect(ends('0', [plans.weekly, plans.stop])).toEqual([plans.weekly.id]);
    // One that was stopped, but not in a final block, is ended once more.
    expect(ends('1000000', [plans.weekly, plans.weeklyEndedNow])).toEqual([plans.weeklyEndedNow.id]);
  });
  // Catches: the coin sold that a stop is there to protect, and nobody told that the stop sells nothing from then on.
  it('says before the press that something else waits for the same money', () => {
    const s = stand({ view: EXAMPLES.wallet.running }),
      sell = (give: string) => s.it.look({ do: 'now', side: 'sell', coin: 'ETH', give, opened: 1 });
    expect(sell('4')).toEqual([]);
    expect(sell('5')).toMatchObject([{ weight: 'warns', words: expect.stringContaining('need this ETH too') }]);
  });
  // Catches: advice to end a permission that a waiting order still lives on.
  it('knows which permission nothing needs, and advises nothing while it reads', () => {
    expect(permitsOf(desk, EXAMPLES.wallet.ended)).toContainEqual({ asset: 'USDC', most: '1500', needed: '1000', for: 'orders' });
    expect(permitsOf(desk, EXAMPLES.wallet.late)).toEqual([]);
    const s = stand({ view: EXAMPLES.wallet.late });
    expect(known(s.it.now.read()).off).toContain('down');
    expect(s.it.look(swap())).toMatchObject([{ weight: 'stops' }]);
  });
  // Catches: “nobody may take anything out of it” over permissions for thousands, while the service still reads and told none of them.
  it('never takes permissions that weren’t read for none', () => {
    const s = stand({ view: EXAMPLES.wallet.late });
    expect(s.it.permits.read()).toMatchObject({ is: 'unknown' });
    expect(s.it.aside.read()).toMatchObject({ is: 'unknown' });
    expect(known(s.it.now.read()).notes).toContainEqual(expect.stringContaining('Our service was down'));
    expect(known(stand({ view: EXAMPLES.wallet.empty }).it.permits.read())).toEqual([]);
  });
  // Catches: an amount that passes through a floating-point number, or is silently cut.
  it('counts in whole units and refuses what a coin can’t say', () => {
    expect(unitsOf('1.2345678', 6)).toBeNull();
    expect(ofUnits(unitsOf('1.234567', 6)!, 6)).toBe('1.234567');
  });
});

/** The same numbers for the same seed. A failure names it: SEED=<it> ROUNDS=1 plays that one again. */
const ROUNDS = Number(process.env['ROUNDS'] ?? 150),
  /** Those that once failed are always among them. */
  SEEDS = storySeeds({
    count: ROUNDS,
    from: process.env['SEED'],
    failed: [12014, 20837, 31666, 40333, 50234, 373757088, 373757185, 456669469, 783153980],
    about: ['apps/customer/src/next/live/from-wallet', 'apps/customer/src/next/live/moves/sending', 'packages/onchain-desk-contract'],
  });
function dice(seed: number) {
  let a = seed >>> 0;
  const next = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const whole = (low: number, high: number): number => low + Math.floor(next() * (high - low + 1));
  return { next, whole, one: <T>(list: readonly [T, ...T[]]): T => list[whole(0, list.length - 1)] ?? list[0] };
}
type Dice = ReturnType<typeof dice>;
const rounds = async (play: (r: Dice) => Promise<void>, seeds: readonly number[] = SEEDS): Promise<void> => {
  for (const seed of seeds) {
    await play(dice(seed)).catch((err: unknown) => {
      throw new Error(`seed ${seed}: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
    });
    for (const forget of ofRound.splice(0)) forget();
  }
};
const anyAsk = (r: Dice): WalletAsk =>
  r.one<WalletAsk>([
    swap({ give: `${r.whole(1, 499)}.${r.whole(0, 999_999)}` }),
    {
      do: 'at price',
      side: 'buy',
      coin: 'ETH',
      give: `${r.whole(10, 499)}`,
      price: `${r.whole(1_000, 1_990)}.${r.whole(1, 99)}`,
      days: 30,
      opened: 1,
    },
    { ...weekly, give: `${r.whole(10, 90)}.5`, times: r.whole(2, 12) } as WalletAsk,
    { do: 'stop', side: 'sell', coin: 'ETH', give: '1', price: '1800', days: 30, opened: 1 },
  ]);

describe(`${SEEDS.length} random rounds, the last from seed ${SEEDS.at(-ROUNDS)}`, () => {
  /** An answer with one thing in it that isn't so: a digit, a figure, or a whole step more or less. */
  function lie(value: unknown, r: Dice): unknown {
    if (Array.isArray(value)) {
      if (value.length === 0 || r.next() < 0.15) return r.next() < 0.5 ? value.slice(1) : [...value, ...value.slice(0, 1)];
      const at = r.whole(0, value.length - 1);
      return value.map((x: unknown, i) => (i === at ? lie(x, r) : x));
    }
    if (typeof value === 'object' && value !== null) {
      const at = r.one(Object.keys(value) as [string, ...string[]]);
      return Object.fromEntries(Object.entries(value).map(([k, x]) => [k, k === at ? lie(x, r) : x]));
    }
    if (typeof value === 'number') return r.one([value + 1, value - 1, value * 2, 0]);
    if (typeof value !== 'string') return value;
    const digits = [...value].flatMap((x, i) => (/[0-9a-f]/i.test(x) && i !== 1 ? [i] : []));
    const [at] = digits.slice(r.whole(0, Math.max(0, digits.length - 1)));
    const other = value.startsWith('0x') ? r.one(['0', '1', '7', 'a', 'f']) : r.one(['0', '1', '5', '9']);
    return at === undefined ? value : `${value.slice(0, at)}${other}${value.slice(at + 1)}`;
  }

  // Catches: whatever the service says about an amount, on the page or in what the wallet signs, that isn't in the other as well.
  it('never sign another amount than the page says, whatever the service answers', async () => {
    let [refused, agreed] = [0, 0];
    await rounds(async (r) => {
      const ask = anyAsk(r),
        by = ask.do === 'repeat' || ask.do === 'stop',
        [give, about] = ask.side === 'buy' ? ([6, 18] as const) : ([18, 6] as const);
      let left = r.whole(1, 2);
      const s = stand({
        view: EXAMPLES.wallet.empty,
        answer: (c) => {
          if (c.method !== 'POST' || c.path === '/v1/orders' || c.path.includes('/begun') || left === 0 || r.next() < 0.3) return null;
          const honest = c.path === '/v1/quotes' ? { ...quote, sellAmount: c.body['sellAmount'] } : by ? planOf(c.body) : draftOf(c.body);
          left -= 1;
          return { ok: true, data: lie(honest, r) };
        },
      });
      const page = await s.it.review(ask);
      if ('refused' in page) return void (refused += 1);
      // A permission that is said to replace another one than there is doesn't go out, and then nothing does.
      if ((await s.it.send(page, [])).result === 'refused') {
        expect([s.pay.mock.calls.length, orders(s).length]).toEqual([0, 0]);
        return void (refused += 1);
      }
      agreed += 1;
      const units = unitsOf(ask.give, give)!,
        least = unitsOf(page.least.amount, about)!,
        paid = s.pay.mock.calls.map(([tx]) => tx),
        allowed = paid.filter((tx) => !isAt(desk.contracts.accounts, tx.to)).map((tx) => BigInt(`0x${tx.data.slice(-64)}`)),
        all = ask.do === 'repeat' ? units * BigInt(ask.times) : units;
      expect(unitsOf(page.gives.amount, give), 'what they give').toBe(all);
      expect(allowed, 'what may be taken').toEqual([all]);
      expect(page.permits.map((p) => unitsOf(p.most, give))).toEqual([all]);
      if (by) {
        const placed = paid.filter((tx) => isAt(desk.contracts.accounts, tx.to));
        expect(placed).toHaveLength(1);
        const words =
          ask.do === 'repeat'
            ? [units, unitsOf(page.each!.least, about)!, BigInt(ask.times), BigInt(page.each!.times[0]! / 1000)]
            : [units, least, unitsOf(ask.do === 'stop' ? ask.price : '0', 18)!, BigInt(page.ends / 1000)];
        expect(placed[0]!.data, 'the rule that is placed').toContain(words.map((n) => hex(n)).join(''));
        return;
      }
      const [first] = s.sign.mock.calls,
        { typedData } = first![0] as { typedData: { message: CowOrderWire } },
        { message } = typedData;
      expect([BigInt(message.sellAmount), BigInt(message.buyAmount)], 'what is signed').toEqual([units, least]);
      expect([message.receiver.toLowerCase(), message.validTo * 1000]).toEqual([ME, page.ends]);
      expect(orders(s)[0]?.body['order'], 'what goes to the service').toMatchObject({
        sellAmount: message.sellAmount,
        buyAmount: message.buyAmount,
      });
      // It is held against what they saw: the likely amount less half a percent, or the price that they typed.
      const floor =
        ask.do === 'at price' ? (units * 10n ** 30n) / unitsOf(ask.price, 18)! : (unitsOf(page.about!.amount, about)! * 9_950n) / 10_000n;
      expect(least >= floor && least <= floor + 1n, `${least} is the least of ${floor}`).toBe(true);
    });
    // Rounds in which nothing is signed, or nothing refused, prove nothing.
    expect(Math.min(refused, agreed)).toBeGreaterThan(ROUNDS / 20 - 1);
  });

  // Catches: the same thing ordered in two tabs, whenever the second one is pressed and whatever answer gets lost.
  it('order once from two tabs that were both reviewed before', async () => {
    let [ordered, lost] = [0, 0];
    await rounds(async (r) => {
      localStorage.clear();
      const b = browser({ luck: r.next, lists: r.next() < 0.7 }),
        ask = anyAsk(r),
        starts = r.whole(1, 30);
      let [moment, begun] = [0, null as Promise<unknown> | null];
      const two = b.tab(2),
        one = b.tab(1, () => {
          moment += 1;
          if (ready && moment === starts) begun = two.it.send(second, []);
        });
      let ready = false;
      const [first, second] = [await reviewed(one, ask), await reviewed(two, ask)];
      [ready, moment] = [true, 0];
      const said = await one.it.send(first, []);
      await (begun ?? two.it.send(second, []));
      expect(b.all(), 'orders after both were pressed').toBeLessThan(2);
      // Pressed again, and tried again where the page offers it.
      for (const s of [two, one]) for (const x of known(s.it.items.read())) if (x.may.includes('go on')) await s.it.act(x.id, 'go on');
      await Promise.all([two.it.send(second, []), one.it.send(first, [])]);
      expect(b.all(), 'orders after both were pressed again').toBeLessThan(2);
      ordered += b.all();
      if (said.result === 'unanswered') lost += 1;
    });
    expect(ordered).toBeGreaterThan(ROUNDS / 2);
    expect(lost).toBeGreaterThan(ROUNDS / 40 - 1);
  });
  // Catches: a tab that slept through "take everything away", a sign-out or both, wakes up and goes on with its order. And two tabs that end something past it
  // and give their transactions the same number.
  it('send nothing more from a tab that slept through a stop or a sign-out, whatever the other tabs did meanwhile', async () => {
    let [slept, stopped, went] = [0, 0, 0];
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const plays =
      ({ quiet }: { quiet: boolean }) =>
      async (r: Dice): Promise<void> => {
        localStorage.clear();
        const b = browser({ permits: true }),
          ask = anyAsk(r),
          sleeps = r.whole(1, 24);
        let [moment, ready] = [0, false];
        let wakes: (() => void) | null = null;
        const [two, three] = [b.tab(2), b.tab(3)],
          one = b.tab(1, () => {
            moment += 1;
            if (ready && moment === sleeps) return new Promise<void>((go) => (wakes = go));
          }),
          tabs = [one, two, three] as const,
          others = [two, three] as const;
        const first = await reviewed(one, ask);
        [ready, moment] = [true, 0];
        let over = false;
        const goes = one.it.send(first, []).finally(() => (over = true));
        for (let n = 0; n < 60 && !over && wakes === null; n += 1) await b.passes(500);
        if (wakes === null) return expect(over, 'it neither sleeps nor ends').toBe(true);
        slept += 1;
        const sent = (): number[] => [one.pay.mock.calls.length, one.sign.mock.calls.length, orders(one).length];
        const before = sent();
        let ended = false;
        for (let n = r.whole(1, 4); n > 0; n -= 1) {
          for (const s of others) s.mine.set(b.now());
          const picked = r.one([
            'ends',
            'both end',
            'signs out',
            'signs out and in',
            'everybody signs out and in',
            'orders',
            'a pause',
          ] as const);
          const what = quiet && picked !== 'orders' ? 'a pause' : picked;
          if (what === 'ends' || what === 'both end') {
            const said = Promise.all((what === 'ends' ? [r.one([two, three])] : others).map((s) => s.it.allow('nothing')));
            await b.passes(20_000);
            if ((await said).some((x) => 'ok' in x)) ended = true;
          }
          if (what === 'signs out' || what === 'signs out and in' || what === 'everybody signs out and in') {
            const who = what === 'everybody signs out and in' ? tabs : others;
            for (const s of who) s.user.set(null);
            sweep(null);
            if (what !== 'signs out') for (const s of who) s.user.set('sam');
            ended = true;
          }
          if (what === 'orders') {
            const s = r.one([two, three]);
            const page = await s.it.review(anyAsk(r));
            const said = 'refused' in page ? null : s.it.send(page, []);
            await b.passes(20_000);
            if (said) expect((await said).result, 'another tab orders while this one is in the middle of it').toBe('refused');
          }
          if (what === 'a pause') await vi.advanceTimersByTimeAsync(1_200_000);
        }
        const wake = wakes as (() => void) | null;
        wake?.();
        await b.passes(20_000);
        const said = await goes;
        if (ended) {
          stopped += 1;
          expect(sent(), `what went out after it woke up: ${said.result}`).toEqual(before);
        } else if (said.result === 'accepted') went += 1;
        expect(b.all()).toBeLessThan(2);
        // What lay with the sleeping tab's wallet already had its number.
        const numbers = others.flatMap((x) => x.pay.mock.calls.map(([, , number]) => number));
        expect(new Set(numbers).size, `a number for each transaction: ${numbers.join(' ')}`).toBe(numbers.length);
      };
    try {
      await rounds(plays({ quiet: false }));
      // Beside all of those some in which nobody ends anything, so that the order goes on after all. Else it might as well never go on.
      await rounds(plays({ quiet: true }), SEEDS.slice(-Math.ceil(ROUNDS / 5)));
    } finally {
      vi.useRealTimers();
    }
    expect(Math.min(slept / 4, stopped / 2, went * 3)).toBeGreaterThan(ROUNDS / 20 - 1);
  });
  // Catches: at whatever moment somebody signs out, a signature that stays, something that still goes out, or a second order after they are back.
  it('leave nothing behind and order nothing twice, at whatever moment somebody signs out', async () => {
    let [twice, placedOnce] = [0, 0];
    await rounds(async (r) => {
      localStorage.clear();
      const user = box<string | null>('sam'),
        off = watchPayLinks(user),
        ask = r.next() < 0.3 ? swap() : weekly,
        leaves = r.whole(1, 80),
        chain = { nonce: 5, there: new Set<string>(), gas: 10n ** 18n, waiting: 0, block: 100 },
        after: string[] = [];
      let [moment, placedAt] = [0, null as number | null];
      const each = (): void => {
          moment += 1;
          if (moment === leaves) user.set(null);
        },
        s = stand(
          {
            user,
            each,
            goings: keeper(user)<readonly Going[]>('from-wallet-goings', []),
            answer: (c) => {
              if (moment > leaves && c.method === 'POST') after.push(c.path);
              return c.path !== '/v1/orders'
                ? null
                : r.one([
                    null,
                    LOST,
                    { ok: false, reason: 'error', status: 409, message: '', code: 'onchain_desk.not_approved' },
                    { ok: false, reason: 'error', status: 503, message: '' },
                  ]);
            },
          },
          chain,
        );
      const mined = (tx: { to: string; data: string }): void => {
        chain.block += 1;
        chain.nonce += 1;
        chain.there.add(`${tx.to} ${tx.data}`);
        if (isAt(desk.contracts.accounts, tx.to)) placedAt = chain.block;
      };
      const waits: { to: string; data: string }[] = [];
      s.pay.mockImplementation(async (tx) => {
        if (moment >= leaves) after.push('a transaction');
        if (r.next() < 0.7) mined(tx);
        else {
          waits.push(tx);
          chain.waiting = 1;
        }
        each();
        return r.next() < 0.6 ? { is: 'sent', hash: `0x${'ab'.repeat(32)}` } : { is: 'lost' };
      });
      const page = await s.it.review(ask);
      if (!('refused' in page)) await s.it.send(page, []);
      if (user.read() !== null) user.set(null);
      expect(after, 'what still went out after they had left').toEqual([]);
      expect(JSON.stringify({ ...localStorage })).not.toContain(SIG);
      off();
      if (ask.do !== 'repeat') return;

      // They are back at once. The network may have taken the rest by now, and the service has read some of it.
      const [tx] = waits;
      const isOut = placedAt !== null || (tx !== undefined && isAt(desk.contracts.accounts, tx.to));
      if (tx && r.next() < 0.5) {
        mined(tx);
        chain.waiting = 0;
      }
      const counted = chain.block - r.whole(0, 2),
        has = placedAt !== null && counted >= placedAt,
        view: WalletView = { ...EXAMPLES.wallet.empty, plans: has ? [EXAMPLES.plans.weekly] : [] },
        back = stand(
          {
            // The page may have been read before that one was in the list.
            view: r.next() < 0.5 ? view : EXAMPLES.wallet.empty,
            answer: (c) =>
              c.path === `/v1/wallets/${ME}`
                ? { ok: true, data: view }
                : c.path === '/v1/plans/repeat' && Number(c.body['after']) > counted
                  ? { ok: false, reason: 'error', status: 409, message: '', code: 'onchain_desk.still_counting' }
                  : null,
          },
          chain,
        ),
        shown = known(back.it.items.read()).length > 0,
        again = await back.it.review(weekly);
      if (isOut) placedOnce += 1;
      if (isOut && !('refused' in again)) {
        twice += 1;
        expect(shown, 'the first one stood on the page before a second one was offered').toBe(true);
      }
    });
    expect(placedOnce).toBeGreaterThan(ROUNDS / 20 - 1);
    expect(twice).toBeLessThan(placedOnce);
  });
});
