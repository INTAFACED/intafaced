import {
  decodeAbiParameters,
  decodeFunctionData,
  encodeAbiParameters,
  getAddress,
  hashTypedData,
  keccak256,
  maxUint256,
  parseAbiParameters,
  slice,
  toHex,
  type Address,
  type Hex,
  zeroAddress,
} from 'viem';
import {
  counts,
  gapsIn,
  readFilled,
  type Asked,
  type ChainEvent,
  type CowOrderOnChain,
  type Filled,
  type Gap,
  type Header,
  type Price,
} from '../../src/chain/chain.js';
import { NETWORK, type CowOrderWire } from '@intafaced/onchain-desk-contract';
import { COW, TOKENS, tokenAt, type Token } from '../../src/chain/network.js';
import { ACCOUNTS_ABI, COMPOSABLE_ABI, POLLER_ABI, REPEAT_ABI, SETTLEMENT_ABI, TOKEN_ABI } from '../../src/cow/abi.js';
import { BALANCE_ERC20, digestInUid, DOMAIN, KIND_SELL, orderUid, uidOf } from '../../src/cow/order.js';
import { planId, scheduleId, STOP_ORDER, type PlanParams } from '../../src/cow/plan.js';
import { ONE } from '../../src/money.js';
import { COW_STOP, COW_STOP_INPUT } from '../support/cow-stop.js';

/**
 * CoW's contracts, two tokens and two price feeds as a model in memory, so that thousands of random runs need no chain. It does what the
 * real contracts were seen to do in the end-to-end tests, for the calls this desk makes and no others. It is a model: what it proves is
 * that our own rules hold if the contracts behave like this.
 */
/** Our two rules, as their contracts read them. Nothing of our service's own reading is used here, so it cannot hide a mistake of its own. */
const REPEAT_INPUT = parseAbiParameters(
  '(address sellToken, address buyToken, address receiver, uint256 sellPerPart, uint256 leastPerPart, uint32 parts, uint32 firstAt, uint32 every, uint32 openFor, uint16 toleranceBps, bytes32 appData)',
);
const STOP_INPUT = parseAbiParameters(
  '(address sellToken, address buyToken, address receiver, uint256 sellAmount, uint256 leastAmount, uint256 trigger, uint32 validTo, bytes32 appData)',
);
export const MAX_OPEN_FOR = 3_600;
export const MAX_TOLERANCE_BPS = 500;
const KIND_BUY = keccak256(toHex('buy'));
/** Any order, also one that our service would never write down. */
const ORDER_TYPES = {
  Order: [
    ...(['sellToken', 'buyToken', 'receiver'] as const).map((name) => ({ name, type: 'address' })),
    ...(['sellAmount', 'buyAmount'] as const).map((name) => ({ name, type: 'uint256' })),
    { name: 'validTo', type: 'uint32' },
    { name: 'appData', type: 'bytes32' },
    { name: 'feeAmount', type: 'uint256' },
    { name: 'kind', type: 'string' },
    { name: 'partiallyFillable', type: 'bool' },
    { name: 'sellTokenBalance', type: 'string' },
    { name: 'buyTokenBalance', type: 'string' },
  ],
};
export const uidOnChain = (o: CowOrderOnChain, owner: Address): Hex =>
  uidOf(
    hashTypedData({
      domain: DOMAIN,
      types: ORDER_TYPES,
      primaryType: 'Order',
      message: { ...o, kind: o.kind === KIND_BUY ? 'buy' : 'sell', sellTokenBalance: 'erc20', buyTokenBalance: 'erc20' },
    }),
    owner,
    o.validTo,
  );

const lower = <T extends string>(text: T): T => text.toLowerCase() as T;
const FINAL_AFTER = 768n;
export const REPEAT: Address = lower(NETWORK.ours.repeatOrder);
const BPS = 10_000n;

interface Schedule {
  readonly funder: Address;
  readonly owner: Address;
  readonly params: PlanParams;
}
interface State {
  /** `token:owner` and `token:owner:spender`. */
  readonly balances: Map<string, bigint>;
  readonly allowances: Map<string, bigint>;
  /** `account:plan`. */
  readonly agreed: Set<string>;
  readonly schedules: Map<Hex, Schedule>;
  readonly epochs: Map<Hex, bigint>;
  readonly roots: Map<Address, Hex>;
  /** `schedule:digest`. */
  readonly funded: Set<string>;
  readonly filled: Map<Hex, bigint>;
  readonly rounds: Map<Address, { answer: bigint; at: bigint }[]>;
}
interface Mined extends Header {
  readonly state: State;
  readonly events: readonly ChainEvent[];
}
type What = ChainEvent extends infer E ? (E extends ChainEvent ? Omit<E, 'block' | 'logIndex' | 'tx'> : never) : never;

class Reverted extends Error {}
const no = (why: string): never => {
  throw new Reverted(why);
};

export class MemoryChain {
  readonly logRange = 1_000;
  private blocks: Mined[] = [];
  private count = 0;
  /** Every block there ever was, by its hash: a node on another branch still has those that were replaced. */
  private readonly known = new Map<Hex, Mined>();
  private replaced: Mined | null = null;
  /** No question is answered before this is over. */
  silence: Promise<void> | null = null;
  /** What our node says when it is asked for the final block. `branch`: the last block that was replaced. */
  finality: 'fine' | 'fails' | 'hangs' | 'newest' | 'branch' = 'fine';
  /**
   * The nodes behind our address. Each question goes to one of them by chance. `still`: it stopped at some block and answers as if that were
   * the newest. `behind`: some blocks late. `branch`: it stays on blocks that were replaced. Empty: one node that has everything.
   */
  nodes: ('fine' | 'still' | 'behind' | 'branch')[] = [];
  /** For so many blocks a node knows what the contracts remembered, as an ordinary one does. For ever if nothing is said. */
  keepsState = Infinity;
  /** Blocks of which a node leaves out what was reported, and how often it still does. It has the block all the same. */
  readonly leftOut = new Map<Hex, number>();
  /** Which node answers next. */
  pick: () => number = Math.random;
  private stands: Mined[] | null = null;
  private branch: Mined[] | null = null;
  /** From now on the node that stands still has nothing new. */
  standStill = (): void => void (this.stands = [...this.blocks]);
  /**
   * What the desk asks. The whole question is answered by one node, from its own blocks. One that does not have a block refuses, but asked
   * for a range it gives what it has and says nothing about the rest, as older nodes do.
   */
  asked<T>(question: () => Promise<T>): Promise<T> {
    if (this.nodes.length === 0) return question();
    const node = this.nodes[Math.floor(this.pick() * this.nodes.length)]!;
    const ours = this.blocks;
    const late = ours.slice(0, Math.max(1, ours.length - 1 - Math.floor(this.pick() * 8)));
    const theirs = node === 'still' ? (this.stands ?? ours) : node === 'branch' ? (this.branch ?? ours) : node === 'behind' ? late : ours;
    this.blocks = theirs;
    this.only = true;
    try {
      // Every answer is worked out before the first wait.
      return question();
    } finally {
      this.blocks = ours;
      this.only = false;
    }
  }
  /** The node that answers has no other blocks than its own. */
  private only = false;
  private find(hash: Hex): Mined | undefined {
    const block = this.known.get(hash);
    return block && (!this.only || this.blocks[Number(block.number)] === block) ? block : undefined;
  }
  /** How often it was asked for that. */
  finalAsked = 0;
  /** The longest this chain ever was. */
  highest = 0;

  constructor(start: bigint) {
    const state: State = {
      balances: new Map(),
      allowances: new Map(),
      agreed: new Set(),
      schedules: new Map(),
      epochs: new Map(),
      roots: new Map(),
      funded: new Set(),
      filled: new Map(),
      rounds: new Map(TOKENS.map((t) => [lower(t.feed), []])),
    };
    const hash = this.nextHash();
    this.blocks.push({ number: 0n, hash, parent: `0x${'0'.repeat(64)}`, time: start, state, events: [], mayHold: false });
    this.known.set(hash, this.blocks[0]!);
  }

  private nextHash = (): Hex => keccak256(toHex(++this.count, { size: 32 }));
  private get head(): Mined {
    return this.blocks.at(-1)!;
  }
  private at(which?: bigint | Hex): Mined {
    if (which === undefined) return this.head;
    return (typeof which === 'bigint' ? this.blocks[Number(which)] : this.find(which)) ?? no('no such block');
  }
  /** What the contracts knew at a block. */
  private knownAt(which?: bigint | Hex): Mined {
    const block = this.at(which);
    return Number(this.head.number - block.number) > this.keepsState ? no('no such block') : block;
  }
  get newest(): bigint {
    return this.head.number;
  }
  get time(): number {
    return Number(this.head.time);
  }

  // ------------------------------------------------------------------ making blocks

  /** One block with one piece of work in it. What fails changes nothing. */
  private block(work: (state: State, tell: (event: What) => void, now: bigint) => void, seconds = 2): { ok: boolean; hash: Hex } {
    const time = this.head.time + BigInt(seconds);
    const [number, tx] = [this.head.number + 1n, this.nextHash()];
    const state = structuredClone(this.head.state);
    const events: ChainEvent[] = [];
    let ok = true;
    try {
      work(state, (event) => events.push({ ...event, block: number, logIndex: events.length, tx } as ChainEvent), time);
    } catch (err) {
      if (!(err instanceof Reverted)) throw err;
      ok = false;
    }
    const made: Mined = {
      number,
      hash: this.nextHash(),
      parent: this.head.hash,
      time,
      state: ok ? state : this.head.state,
      events: ok ? events : [],
      mayHold: events.length > 0,
    };
    this.blocks.push(made);
    this.known.set(made.hash, made);
    return { ok, hash: tx };
  }
  mine = (blocks: number, seconds = 2): void => {
    for (let i = 0; i < blocks; i++) this.block(() => undefined, seconds);
  };
  /** A block by its hash, also one that was replaced. */
  header = (hash: Hex): Header => this.view(this.at(hash));
  /** Every signed order that had traded at this block, going back from it parent by parent. */
  soldBy = (hash: Hex): ReadonlySet<Hex> => {
    const sold = new Set<Hex>();
    for (let at = this.known.get(hash); at !== undefined; at = this.known.get(at.parent))
      for (const e of at.events) if (e.kind === 'trade') sold.add(e.uid);
    return sold;
  };
  goTo = (time: number): void => {
    if (time > this.time) this.block(() => undefined, time - this.time);
  };
  give = (token: Token, to: Address, units: bigint): void =>
    void this.block((s) => s.balances.set(`${lower(token.address)}:${lower(to)}`, this.balanceIn(s, token.address, to) + units));
  /** The account agrees to many orders with one number, as other apps can have it do. */
  agreeToMany = (account: Address, root: Hex): void => void this.block((s) => s.roots.set(lower(account), root));
  push = (token: Token, answer: bigint): void =>
    void this.block((s, _tell, now) => s.rounds.get(lower(token.feed))!.push({ answer, at: now }));
  /** Everything after this block never happened. The clock goes on all the same: the blocks that come instead carry the time it is now. */
  rewind = (to: bigint, clockToo = false): void => {
    const now = this.time;
    this.highest = Math.max(this.highest, this.blocks.length - 1);
    this.replaced = this.head;
    this.branch = [...this.blocks];
    this.blocks = this.blocks.slice(0, Number(to) + 1);
    // A test chain that is set back is set back in time as well.
    if (!clockToo) this.goTo(now);
  };

  /** A transaction of a wallet. */
  send = (from: Address, to: string, data: string): { ok: boolean; hash: Hex } =>
    this.block((s, tell, now) => this.call(s, lower(from), lower(to) as Address, data as Hex, tell, now));

  private call(s: State, sender: Address, to: Address, data: Hex, tell: (event: What) => void, now: bigint): void {
    if (tokenAt(to)) {
      const { functionName, args } = decodeFunctionData({ abi: TOKEN_ABI, data });
      if (functionName === 'approve') return void s.allowances.set(`${to}:${sender}:${lower(args[0])}`, args[1]);
      if (functionName === 'transfer') return this.move(s, to, sender, args[0], args[1]);
    }
    if (to === lower(COW.accounts.address)) {
      const { functionName, args } = decodeFunctionData({ abi: ACCOUNTS_ABI, data });
      if (functionName !== 'executeOwnHooks') return no('not modelled');
      const account = accountOf(sender);
      for (const c of args[0]) {
        const before = structuredClone(s);
        try {
          this.call(s, account, lower(c.target), c.callData, tell, now);
        } catch (err) {
          if (!c.allowFailure) throw err;
          Object.assign(s, before);
        }
      }
      return;
    }
    if (to === lower(COW.composable.address)) {
      const { functionName, args } = decodeFunctionData({ abi: COMPOSABLE_ABI, data });
      if (functionName === 'create') {
        const params = { handler: lower(args[0].handler), salt: lower(args[0].salt), staticInput: lower(args[0].staticInput) };
        s.agreed.add(`${sender}:${planId(params)}`);
        return tell({ kind: 'created', account: sender, params });
      }
      if (functionName === 'remove') return void s.agreed.delete(`${sender}:${args[0]}`);
      if (functionName === 'setRoot') return void (BigInt(args[0]) === 0n ? s.roots.delete(sender) : s.roots.set(sender, args[0]));
    }
    if (to === lower(COW.settlement.address)) {
      const { functionName, args } = decodeFunctionData({ abi: SETTLEMENT_ABI, data });
      if (functionName !== 'invalidateOrder') return no('not modelled');
      const uid = lower(args[0]);
      if (slice(uid, 32, 52) !== sender) no('GPv2: caller does not own order');
      s.filled.set(uid, maxUint256);
      return tell({ kind: 'invalidated', uid, time: now });
    }
    if (to === lower(COW.poller.address)) {
      const { functionName, args } = decodeFunctionData({ abi: POLLER_ABI, data });
      if (functionName === 'registerFromShed') {
        const { handler, authEpoch, funder, owner, salt, staticInput } = args[0];
        if (accountOf(funder) !== sender || lower(owner) !== sender) no('UnauthorizedShed');
        const id = scheduleId({ funder, handler, account: owner, salt });
        if (s.schedules.has(id)) no('AlreadyRegistered');
        if ((s.epochs.get(id) ?? 0n) !== authEpoch) no('InvalidAuthEpoch');
        const params = { handler: lower(handler), salt: lower(salt), staticInput: lower(staticInput) };
        s.schedules.set(id, { funder: lower(funder), owner: sender, params });
        return tell({ kind: 'registered', schedule: id, account: sender, wallet: lower(funder), epoch: authEpoch, plan: planId(params) });
      }
      if (functionName === 'revokeFromShed') {
        const [handler, funder, owner, salt, epoch] = args;
        if (accountOf(funder) !== sender) no('UnauthorizedShed');
        const id = scheduleId({ funder, handler, account: owner, salt });
        if ((s.epochs.get(id) ?? 0n) !== epoch) no('InvalidAuthEpoch');
        s.schedules.delete(id);
        s.epochs.set(id, epoch + 1n);
        return tell({ kind: 'revoked', schedule: id });
      }
      if (functionName === 'pollFunds') return this.fetchPart(s, args[0], tell, now);
    }
    if (to === REPEAT) {
      const { functionName, args } = decodeFunctionData({ abi: REPEAT_ABI, data });
      if (functionName === 'requireBalance') return this.balanceIn(s, args[0], args[1]) === args[2] ? undefined : no('BalanceChanged');
    }
    return no('not modelled');
  }

  /** What would be. Whatever is done in it never happened. */
  async trial<T>(work: () => Promise<T>): Promise<T> {
    const blocks = this.blocks;
    this.blocks = [...blocks];
    try {
      return await work();
    } finally {
      this.blocks = blocks;
    }
  }
  /** All that the contracts remember now, each thing under its name. */
  remembers(): ReadonlyMap<string, string> {
    const s = this.head.state;
    return new Map([
      ...[...s.balances].map(([k, v]) => [`holds ${k}`, String(v)] as const),
      ...[...s.allowances].map(([k, v]) => [`may take ${k}`, String(v)] as const),
      ...[...s.agreed].map((k) => [`agreed ${k}`, '1'] as const),
      ...[...s.schedules.keys()].map((k) => [`fetches for ${k}`, '1'] as const),
      ...[...s.epochs].map(([k, v]) => [`epoch ${k}`, String(v)] as const),
      ...[...s.roots].map(([k, v]) => [`root ${k}`, String(BigInt(v))] as const),
      ...[...s.funded].map((k) => [`funded ${k}`, '1'] as const),
      ...[...s.filled].map(([k, v]) => [`filled ${k}`, String(v)] as const),
    ]);
  }

  private balanceIn = (s: State, token: string, owner: string): bigint => s.balances.get(`${lower(token)}:${lower(owner)}`) ?? 0n;
  private move(s: State, token: string, from: string, to: string, units: bigint): void {
    if (this.balanceIn(s, token, from) < units) no('balance');
    s.balances.set(`${lower(token)}:${lower(from)}`, this.balanceIn(s, token, from) - units);
    s.balances.set(`${lower(token)}:${lower(to)}`, this.balanceIn(s, token, to) + units);
  }
  private spend(s: State, token: string, owner: string, spender: string, to: string, units: bigint): void {
    const key = `${lower(token)}:${lower(owner)}:${lower(spender)}`;
    const allowed = s.allowances.get(key) ?? 0n;
    if (allowed < units) no('allowance');
    // USDC and WETH both leave the largest allowance as it is.
    if (allowed !== 2n ** 256n - 1n) s.allowances.set(key, allowed - units);
    this.move(s, token, owner, to, units);
  }

  private fetchPart(s: State, id: Hex, tell: (event: What) => void, now: bigint): void {
    const schedule = s.schedules.get(id) ?? no('NoSchedule');
    if (!s.agreed.has(`${schedule.owner}:${planId(schedule.params)}`)) no('OrderNotLive');
    const asked = this.rule(s, schedule.owner, schedule.params, now);
    if (asked.at !== 'order') return no(asked.reason);
    const digest = digestInUid(uidOnChain(asked.order, schedule.owner));
    if (s.funded.has(`${id}:${digest}`)) return;
    s.funded.add(`${id}:${digest}`);
    this.spend(s, asked.order.sellToken, schedule.funder, COW.poller.address, schedule.owner, asked.order.sellAmount);
    tell({ kind: 'pulled', schedule: id, digest, units: asked.order.sellAmount, time: now });
  }

  /**
   * A solver fills an order for exactly its least amount, or a share of it if the order allows that. The money comes from the account,
   * fetched just before or not.
   */
  settle = (uid: Hex, account: Address, params: PlanParams, schedule: Hex | null, part?: bigint): boolean =>
    this.block((s, tell, now) => {
      if (schedule !== null) {
        const before = structuredClone(s);
        try {
          this.fetchPart(s, schedule, tell, now);
        } catch (err) {
          if (!(err instanceof Reverted)) throw err;
          Object.assign(s, before);
        }
      }
      if (!s.agreed.has(`${account}:${planId(params)}`)) no('signature');
      const asked = this.rule(s, account, params, now);
      if (asked.at !== 'order') return no('signature');
      if (uidOnChain(asked.order, account) !== uid) return no('another order');
      const { sellToken, buyToken, receiver, partiallyFillable, kind } = asked.order;
      const before = s.filled.get(uid) ?? 0n;
      // Counted in the token whose amount is fixed: the sold one, or for a buy order the bought one.
      const whole = kind === KIND_BUY ? asked.order.buyAmount : asked.order.sellAmount;
      const now_ = partiallyFillable ? (part ?? whole) : whole;
      if (before === maxUint256 || before + now_ > whole) return no('GPv2: order filled');
      const [sellAmount, buyAmount] = [(asked.order.sellAmount * now_) / whole, (asked.order.buyAmount * now_ + whole - 1n) / whole];
      this.spend(s, sellToken, account, COW.vaultRelayer.address, COW.settlement.address, sellAmount);
      s.balances.set(`${lower(buyToken)}:${lower(receiver)}`, this.balanceIn(s, buyToken, receiver) + buyAmount);
      s.filled.set(uid, before + now_);
      tell({
        kind: 'trade',
        owner: account,
        sellToken: lower(sellToken),
        buyToken: lower(buyToken),
        sold: sellAmount,
        bought: buyAmount,
        uid,
        time: now,
      });
    }).ok;

  /** Whoever has a signed order fills it for its least amount. Nobody at CoW is asked, and no list of ours: its signature is all it takes. */
  settleSigned = (order: CowOrderWire, owner: Address): boolean =>
    this.block((s, tell, now) => {
      const uid = orderUid(order, owner);
      if (now > BigInt(order.validTo)) no('GPv2: order expired');
      if ((s.filled.get(uid) ?? 0n) !== 0n) no('GPv2: order filled');
      const [sold, bought] = [BigInt(order.sellAmount), BigInt(order.buyAmount)];
      const [sellToken, buyToken] = [lower(order.sellToken) as Address, lower(order.buyToken) as Address];
      this.spend(s, sellToken, owner, COW.vaultRelayer.address, COW.settlement.address, sold);
      s.balances.set(`${buyToken}:${lower(order.receiver)}`, this.balanceIn(s, buyToken, order.receiver) + bought);
      s.filled.set(uid, sold);
      tell({ kind: 'trade', owner: lower(owner), sellToken, buyToken, sold, bought, uid, time: now });
    }).ok;

  // ------------------------------------------------------------------ the rule contracts: our two, and CoW's own for stops

  private rule(s: State, account: Address, params: PlanParams, now: bigint): Asked {
    const unsure = (reason: string): Asked => ({ at: 'unsure', reason });
    const terms =
      params.handler === REPEAT
        ? { kind: 'repeat' as const, ...decodeAbiParameters(REPEAT_INPUT, params.staticInput)[0] }
        : params.handler === STOP_ORDER
          ? { kind: 'stop' as const, ...decodeAbiParameters(STOP_INPUT, params.staticInput)[0] }
          : params.handler === COW_STOP
            ? { kind: "CoW's stop" as const, ...decodeAbiParameters(COW_STOP_INPUT, params.staticInput)[0] }
            : null;
    if (terms === null) return unsure('no such rule');
    const [sell, buy] = [tokenAt(terms.sellToken)!, tokenAt(terms.buyToken)!];
    const latest = (t: Token) => s.rounds.get(lower(t.feed))!.at(-1);
    const order = (buyAmount: bigint, validTo: number, sellAmount: bigint, buying = false, inPieces = false): Asked => ({
      at: 'order',
      signature: '0x',
      order: {
        sellToken: terms.sellToken,
        buyToken: terms.buyToken,
        receiver: terms.receiver,
        sellAmount,
        buyAmount,
        validTo,
        appData: terms.appData,
        feeAmount: 0n,
        kind: buying ? KIND_BUY : KIND_SELL,
        partiallyFillable: inPieces,
        sellTokenBalance: BALANCE_ERC20,
        buyTokenBalance: BALANCE_ERC20,
      } satisfies CowOrderOnChain,
    });
    if (terms.kind === "CoW's stop") {
      if (now > BigInt(terms.validTo)) return unsure('order expired');
      const [a, b] = [latest(sell), latest(buy)];
      if (!a || !b || a.answer <= 0n || b.answer <= 0n) return unsure('oracle invalid price');
      const oldest = now - terms.maxTimeSinceLastOracleUpdate;
      if (a.at < oldest || b.at < oldest) return { at: 'soon', reason: 'oracle stale price' };
      if ((a.answer * ONE) / b.answer > terms.strike) return { at: 'soon', reason: 'strike not reached' };
      return order(terms.buyAmount, terms.validTo, terms.sellAmount, !terms.isSellOrder, terms.isPartiallyFillable);
    }
    if (accountOf(terms.receiver) !== account) return unsure('receiver');
    const newest = (t: Token): bigint => {
      const round = latest(t);
      return !round || round.answer <= 0n || now - round.at > BigInt(t.maxPriceAge) ? 0n : round.answer;
    };
    if (terms.kind === 'stop') {
      if (now > BigInt(terms.validTo)) return unsure('ran out');
      if (newest(sell) === 0n || newest(buy) === 0n) return { at: 'soon', reason: 'no fresh price now' };
      if (newest(sell) * ONE > terms.trigger * newest(buy)) return { at: 'soon', reason: 'above the trigger' };
      return order(terms.leastAmount, terms.validTo, terms.sellAmount);
    }
    if (terms.toleranceBps > MAX_TOLERANCE_BPS) return unsure('tolerance');
    if (terms.openFor === 0 || terms.openFor > terms.every || terms.openFor > MAX_OPEN_FOR) return unsure('open time');
    const first = BigInt(terms.firstAt);
    if (now < first) return { at: 'later', time: terms.firstAt, reason: 'not started' };
    const part = (now - first) / BigInt(terms.every);
    if (part >= BigInt(terms.parts)) return unsure('finished');
    const start = first + part * BigInt(terms.every);
    const skip = (reason: string): Asked =>
      part + 1n >= BigInt(terms.parts) ? unsure(reason) : { at: 'later', time: Number(start) + terms.every, reason };
    if (now >= start + BigInt(terms.openFor)) return skip('between parts');
    const before = (t: Token): bigint => {
      const round = s.rounds.get(lower(t.feed))!.findLast((x) => x.at < start - 60n);
      return !round || round.answer <= 0n || start - 60n - round.at > BigInt(t.maxPriceAge) ? 0n : round.answer;
    };
    const worth = (a: bigint, b: bigint, share: bigint): bigint => {
      const [up, down] = [terms.sellPerPart * a * 10n ** BigInt(buy.decimals) * share, b * 10n ** BigInt(sell.decimals) * BPS];
      return up < down ? 0n : (up + down - 1n) / down;
    };
    const tolerance = BigInt(terms.toleranceBps);
    if (before(sell) === 0n || before(buy) === 0n) return skip('no fresh price');
    const fair = worth(before(sell), before(buy), BPS - tolerance);
    const least = fair > terms.leastPerPart ? fair : terms.leastPerPart;
    if (newest(sell) === 0n || newest(buy) === 0n) return { at: 'soon', reason: 'no fresh price now' };
    if (least < worth(newest(sell), newest(buy), BPS - 2n * tolerance)) return { at: 'soon', reason: 'the market moved' };
    return order(least, Number(start) + terms.openFor - 1, terms.sellPerPart);
  }

  // ------------------------------------------------------------------ what our service asks (see src/chain/chain.ts)

  latest = async (): Promise<Header> => this.view(this.head);
  current = this.latest;
  /** The newest block that is as old as Ethereum's final block is at the least. */
  get finalNumber(): bigint {
    const block = this.blocks.findLast((b) => this.head.time - b.time >= FINAL_AFTER);
    return (block ?? this.blocks[0]!).number;
  }
  final = async (): Promise<Header> => {
    this.finalAsked++;
    if (this.finality === 'fails') throw new Error('-32000: finalized block not found');
    if (this.finality === 'hangs') return new Promise(() => undefined);
    if (this.finality === 'newest') return this.view(this.head);
    if (this.finality === 'branch' && this.replaced !== null) return this.view(this.replaced);
    return this.view(this.at(this.finalNumber));
  };
  headers = async (numbers: readonly bigint[]): Promise<(Header | null)[]> => numbers.map((n) => this.block_(n));
  eventsIn = async ({ hash }: { hash: Hex }): Promise<ChainEvent[]> => {
    const { events } = this.at(hash);
    const left = this.leftOut.get(hash) ?? 0;
    if (left > 0) this.leftOut.set(hash, left - 1);
    return left > 0 ? [] : [...events];
  };
  /** Whoever leaves a report out can't show the whole block either. */
  everythingIn = async ({ hash }: { hash: Hex }): Promise<ChainEvent[] | null> =>
    (this.leftOut.get(hash) ?? 0) > 0 ? null : [...this.at(hash).events];
  block_ = (which: bigint | Hex): Header | null => {
    const block = typeof which === 'bigint' ? this.blocks[Number(which)] : this.find(which);
    return block ? this.view(block) : null;
  };
  private view = ({ number, hash, parent, time, events }: Mined): Header => ({ number, hash, parent, time, mayHold: events.length > 0 });
  events = async (from: bigint, to: bigint): Promise<ChainEvent[]> =>
    this.blocks.slice(Number(from), Number(to) + 1).flatMap((b) => [...b.events]);
  accountOf = async (wallet: Address): Promise<Address> => accountOf(wallet);
  /** Ordinary wallets, which sign for themselves. Every other address has code. */
  readonly people = new Set<string>();
  code = async (address: Address): Promise<Hex | undefined> => (this.people.has(lower(address)) ? undefined : '0x60');
  balance = async (token: Address, owner: Address, at?: bigint | Hex): Promise<bigint> =>
    this.balanceIn(this.knownAt(at).state, token, owner);
  fuel = async (owner: Address, at?: bigint | Hex): Promise<bigint> => this.balanceIn(this.knownAt(at).state, zeroAddress, owner);
  allowance = async (token: Address, { owner, spender }: { owner: Address; spender: Address }, at?: bigint | Hex): Promise<bigint> =>
    this.knownAt(at).state.allowances.get(`${lower(token)}:${lower(owner)}:${lower(spender)}`) ?? 0n;
  filled = async (uid: Hex, at?: bigint | Hex): Promise<Filled> => readFilled(this.knownAt(at).state.filled.get(uid) ?? 0n);
  planAgreed = async (account: Address, plan: Hex, at?: bigint | Hex): Promise<boolean> =>
    this.knownAt(at).state.agreed.has(`${lower(account)}:${plan}`);
  root = async (account: Address, at?: bigint | Hex): Promise<Hex | null> => this.knownAt(at).state.roots.get(lower(account)) ?? null;
  schedule = async (id: Hex, at?: bigint | Hex): Promise<{ epoch: bigint; wallet: Address | null }> => {
    const { state } = this.knownAt(at);
    return { epoch: state.epochs.get(id) ?? 0n, wallet: state.schedules.get(id)?.funder ?? null };
  };
  isFunded = (schedule: Hex, digest: Hex): boolean => this.head.state.funded.has(`${schedule}:${digest}`);
  priced = async (token: Token, now: bigint, at?: Hex): Promise<Price | null> => {
    const round = this.knownAt(at).state.rounds.get(lower(token.feed))!.at(-1);
    return round && counts(round, now, token.maxPriceAge) ? round : null;
  };
  gaps = async (token: Token, now: bigint, at?: Hex): Promise<readonly Gap[]> =>
    gapsIn([...this.knownAt(at).state.rounds.get(lower(token.feed))!].reverse(), BigInt(token.maxPriceAge), now);
  price = async (token: Token, now: bigint, at?: Hex): Promise<bigint | null> => (await this.priced(token, now, at))?.answer ?? null;
  wouldPass = async (from: Address, to: Address, data: Hex): Promise<boolean> => {
    try {
      this.call(structuredClone(this.head.state), lower(from), lower(to), data, () => undefined, this.head.time);
      return true;
    } catch (err) {
      if (err instanceof Reverted) return false;
      throw err;
    }
  };
  ask = async (account: Address, params: PlanParams, at?: bigint | Hex): Promise<Asked> => {
    const { state, time } = this.knownAt(at);
    if (!state.agreed.has(`${lower(account)}:${planId(params)}`)) return { at: 'over', reason: 'stopped by its owner' };
    return this.rule(state, lower(account), params, time);
  };
}

/** Each wallet has one order account, as in CoW's factory. */
export const accountOf = (wallet: string): Address =>
  lower(getAddress(slice(keccak256(encodeAbiParameters([{ type: 'address' }], [getAddress(wallet)])), 12)));
