import {
  createPublicClient,
  createTestClient,
  decodeEventLog,
  decodeFunctionData,
  decodeFunctionResult,
  encodeAbiParameters,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  http,
  keccak256,
  numberToHex,
  parseTransaction,
  recoverTransactionAddress,
  zeroAddress,
  type Address,
  type Hex,
  type TransactionSerialized,
} from 'viem';
import { z } from 'zod';
import { loadArtifact } from '../chain/artifacts.js';
import { OPEN } from './look.js';

/** The network of a random story, for `random.test.ts`: it is slow, it is busy, it takes blocks back, and at the end it is the judge. */
const { abi } = loadArtifact('AccountKeeper');

export function numbers(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const whole = (low: number, high: number) => low + Math.floor(next() * (high - low + 1));
  const one = <T>(list: readonly T[]): T => {
    const found = list[whole(0, list.length - 1)];
    if (found === undefined) throw new Error('nothing to choose from');
    return found;
  };
  return { next, whole, one, maybe: (part: number) => next() < part };
}
export type Numbers = ReturnType<typeof numbers>;

const address = z.string().transform((one) => getAddress(one));
const seconds = z.coerce.number();
const stateSchema = z.object({
  owner: address,
  daily: address,
  heir: address,
  next: address,
  guardians: z.array(address),
  threshold: z.number(),
  overrule: z.number(),
  byGuardians: z.boolean(),
  overrules: z.boolean(),
  lastSeen: seconds,
  silence: seconds,
  heirFrom: seconds,
  nextFrom: seconds,
  frozenUntil: seconds,
  round: z.bigint(),
  claims: z.bigint(),
  era: z.bigint(),
});
export type State = z.infer<typeof stateSchema>;
const pair = z.tuple([z.bigint(), z.union([z.bigint(), z.boolean()])]);

export interface Told {
  readonly name: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly key: string;
}
/** One transaction to the contract that is in the chain now. */
export interface Fact {
  readonly block: bigint;
  readonly time: number;
  readonly hash: Hex;
  readonly from: Address;
  readonly name: string;
  readonly args: readonly unknown[];
  readonly data: Hex;
  readonly ok: boolean;
  readonly told: readonly Told[];
}
/** How far the clock of our service and of every page is ahead by now, where a story plays with a wallet that we made. */
export const clock = { aheadMs: 0, runs: false };
/** Holds every question of our service up for a while, each time another one, to play one story in many orders. */
const HOLD = Number(process.env.HOLD ?? 0);
const PIECE = 10_800;
const DAY = 86_400;
const rawTx = z.object({ hash: z.custom<Hex>(), from: address, to: address.nullable(), input: z.custom<Hex>() });
const rawBlock = z.object({ hash: z.string(), timestamp: z.custom<Hex>(), transactions: z.array(rawTx) });
const callsSchema = z.array(z.object({ id: z.unknown(), method: z.string(), params: z.array(z.unknown()).optional() }));
type Calls = z.infer<typeof callsSchema>;
const hexOf = z.custom<Hex>((one) => typeof one === 'string' && one.startsWith('0x'));
const logsOf = z.array(z.object({ blockNumber: hexOf }).loose());
const answers = z.array(z.object({ id: z.unknown() }).loose());

export interface NetDeps {
  readonly url: string;
  readonly chainId: number;
  readonly keeper: Address;
  readonly coin: Address;
  readonly r: Numbers;
  /** How often something goes wrong on the way, from never to 1. */
  readonly trouble: number;
}
export class StoryNet {
  /** While somebody checks what is said, everybody gets every answer. */
  quiet = true;
  /** Transactions that somebody has and the network doesn't. */
  readonly limbo: Hex[] = [];
  facts: Fact[] = [];
  /** How often blocks were taken back. */
  turned = 0;
  /** What a wallet of ours hands in gets lost on the way, and nobody hears so. */
  loses = false;
  /** Somebody of ours hands this in now, whatever becomes of it. */
  tap: ((raw: Hex) => void) | null = null;
  tell: ((what: string) => void) | null = null;
  /** How many questions the nodes got from our side. */
  asked = 0;
  private readonly raws = new Map<Hex, Hex>();
  private saved: { id: Hex; block: bigint }[] = [];
  private blocks: { at: bigint; hash: string }[] = [];
  private readonly client;
  private readonly fetch = globalThis.fetch;
  private stopped = false;
  private turning: Promise<void> = Promise.resolve();

  constructor(readonly deps: NetDeps) {
    this.client = createPublicClient({ transport: http(deps.url, { batch: true, fetchFn: this.fetch }), cacheTime: 0 });
  }
  get reader() {
    return this.client;
  }
  private tester = () => createTestClient({ mode: 'anvil', transport: http(this.deps.url, { fetchFn: this.fetch }) });

  /** From nought on, evenly while there is trouble. What stays below 0.1 goes wrong one time in ten at the most. */
  luck = (): number => (this.quiet || this.deps.trouble === 0 ? 1 : this.deps.r.next() / this.deps.trouble);

  // ---- what goes in, and how it answers our service
  async give(raw: Hex): Promise<string | null> {
    this.raws.set(keccak256(raw), raw);
    await this.turning;
    const [isHeld, why] = await this.tooCheap(raw);
    if (isHeld) return why;
    return this.client.sendRawTransaction({ serializedTransaction: raw }).then(
      () => null,
      (err: unknown) => String(err),
    );
  }
  /** What a wallet that our side runs asks its node. What it hands in can hang or get lost, and so can the answer. */
  async asksNode(method: string, params: unknown[]): Promise<unknown> {
    const luck = this.luck();
    if (method === 'eth_sendRawTransaction') {
      const raw = hexOf.parse(params[0]);
      this.tap?.(raw);
      if (this.loses) {
        this.hold(raw);
        throw new Error('no answer in time');
      }
      if (luck < 0.03) throw new Error('the node is away');
      if (luck < 0.1) {
        this.hold(raw);
        this.tell?.(`      node: ${keccak256(raw).slice(0, 8)} is held somewhere`);
      } else {
        const wrong = await this.give(raw);
        this.tell?.(
          `      node: ${keccak256(raw).slice(0, 8)} number ${parseTransaction(raw).nonce}: ${wrong?.slice(0, 160) ?? 'in'} (${luck.toFixed(2)})`,
        );
        // The node itself says so.
        if (wrong !== null) throw Object.assign(new Error(wrong), { isAnswer: true });
      }
      if (luck < 0.14) throw new Error('no answer in time');
      return keccak256(raw);
    }
    this.asked += 1;
    if (luck < 0.01) throw new Error('the node is away');
    return this.withHanging(
      method,
      params,
      await this.client.request(z.custom<Parameters<typeof this.client.request>[0]>().parse({ method, params })),
    );
  }
  /** What a node says that also knows of what hangs. */
  async withHanging(method: string, params: unknown[], result: unknown): Promise<unknown> {
    const one: z.infer<typeof answers>[number] = { id: 1, result };
    await this.withCheap([{ id: 1, method, params }], [one]);
    return one.result;
  }
  numberOf(hash: Hex): number | null {
    const raw = this.raws.get(hash);
    return raw ? (parseTransaction(raw).nonce ?? 0) : null;
  }
  hold(raw: Hex): void {
    this.raws.set(keccak256(raw), raw);
    this.limbo.push(raw);
  }
  /** What was on its way for longer arrives, or not. */
  async arrive(): Promise<number> {
    const all = this.limbo.splice(0);
    let went = 0;
    for (const raw of all) if ((await this.give(raw)) === null) went += 1;
    return went;
  }
  private async forward(calls: Calls): Promise<z.infer<typeof answers>> {
    if (calls.length === 0) return [];
    if (calls.some((one) => one.method === 'eth_sendRawTransaction')) await this.turning;
    const body = JSON.stringify(calls.map((one) => ({ jsonrpc: '2.0', ...one })));
    const said = await this.fetch(this.deps.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    return answers.parse(await said.json());
  }
  /** The node as our service meets it. */
  async node(body: string): Promise<Response> {
    if (HOLD > 0) await this.later(Math.floor(Math.random() * HOLD));
    const asked: unknown = JSON.parse(body);
    const calls = callsSchema.parse(Array.isArray(asked) ? asked : [asked]);
    if (this.luck() < 0.01) throw new TypeError('the node is away');
    const sends = calls.filter((one) => one.method === 'eth_sendRawTransaction');
    for (const one of sends) this.tap?.(hexOf.parse(one.params?.[0]));
    this.asked += calls.length - sends.length;
    const said = await this.forward(calls.filter((one) => !sends.includes(one)));
    // Behind one address stand many nodes. One that lags knows nothing of the newest blocks, and that is no error.
    for (const one of said)
      if (calls.some(({ id, method }) => id === one.id && method === 'eth_getLogs') && Array.isArray(one.result) && this.luck() < 0.2) {
        const { block } = await this.head();
        one.result = logsOf.parse(one.result).filter((log) => BigInt(log.blockNumber) <= block - 5n);
      }
    for (const one of sends) {
      const raw = hexOf.parse(one.params?.[0]);
      const busy = { id: one.id, jsonrpc: '2.0', error: { code: -32_000, message: 'the node is busy' } };
      this.raws.set(keccak256(raw), raw);
      const luck = this.luck();
      if (luck < 0.08) {
        await this.give(raw);
        said.push(busy);
      } else if (luck < 0.16) {
        this.limbo.push(raw);
        said.push(busy);
      } else if (luck < 0.24) {
        this.limbo.push(raw);
        said.push(Object.assign({ id: one.id, jsonrpc: '2.0' }, { result: keccak256(raw) }));
      } else if (this.dear) {
        const why = await this.give(raw);
        said.push({
          id: one.id,
          jsonrpc: '2.0',
          ...(why === null ? { result: keccak256(raw) } : { error: { code: -32_000, message: why } }),
        });
      } else said.push(...(await this.forward([one])));
    }
    await this.withCheap(calls, said);
    return Response.json(Array.isArray(asked) ? said : said[0]);
  }

  // ---- time and blocks
  /** People and lines take their time. It is counted in answers of the chain, so that what overlaps what doesn't hang on how fast a machine is. */
  async later(much: number): Promise<void> {
    for (let n = 0; n < much; n += 1) await this.client.getBlockNumber();
  }
  async head() {
    const { number, timestamp } = await this.client.getBlock();
    return { block: number, now: Number(timestamp) };
  }
  async pass(much: number): Promise<void> {
    if (clock.runs) clock.aheadMs += much * 1000;
    await this.tester().increaseTime({ seconds: much });
    await this.tester().mine({ blocks: 1 });
  }
  blocksOn = (many: number) => this.tester().mine({ blocks: many });
  /** For a while nothing gets into a block. */
  async stand(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    await this.tester().setAutomine(false);
  }
  async go(): Promise<void> {
    if (!this.stopped) return;
    this.stopped = false;
    await this.tester().mine({ blocks: 1 });
    await this.tester().setAutomine(true);
  }
  /** The node says yes to a transaction a moment before it is in a block. */
  async settled(): Promise<void> {
    let last = -1n;
    while (!this.stopped) {
      const [{ pending }, { block }] = [await this.tester().getTxpoolStatus(), await this.head()];
      if (pending === 0 && block === last) return;
      last = block;
    }
  }
  /** What is sent meanwhile comes after it: a node that mines and is turned back at once ends up with half a block. */
  private async still<T>(work: () => Promise<T>): Promise<T> {
    let over: () => void = () => undefined;
    this.turning = new Promise((done) => (over = done));
    try {
      await this.settled();
      return await work();
    } finally {
      over();
    }
  }
  get stands() {
    return this.stopped;
  }
  async remember(): Promise<void> {
    const saved = await this.still(async () => ({ block: (await this.head()).block, id: await this.tester().snapshot() }));
    this.saved = [...this.saved, saved].slice(-6);
  }
  /** Up to three blocks are taken back, as deep as our warnings wait for. What was in them comes in again, waits somewhere, or is gone. */
  async takeBack(): Promise<number> {
    const { r } = this.deps;
    await this.go();
    const { block: head } = await this.head();
    const found = this.saved.filter((one) => one.block < head && head - one.block <= 3n);
    if (found.length === 0) return 0;
    const to = r.one(found);
    const gone: Hex[] = [];
    for (let at = to.block + 1n; at <= head; at++) gone.push(...(await this.client.getBlock({ blockNumber: at })).transactions);
    // Counted before and after, so that whoever looks in between knows that nothing was sure then.
    this.turned += 1;
    await this.still(() => this.tester().revert({ id: to.id }));
    this.saved = this.saved.slice(0, this.saved.indexOf(to));
    this.turned += 1;
    for (const hash of gone) {
      const raw = this.raws.get(hash);
      if (!raw) continue;
      if (r.maybe(0.5)) await this.give(raw);
      else if (r.maybe(0.6)) this.limbo.push(raw);
    }
    const { block: now } = await this.head();
    if (now <= head) await this.blocksOn(Number(head - now) + 1);
    return Number(head - to.block);
  }

  // ---- what the network forgets, and what hangs in it
  /** A place that it can go back to. */
  mark = () => this.still(async () => ({ block: (await this.head()).block, id: await this.tester().snapshot() }));
  /**
   * The blocks since then never were, and no node knows any more what this key sent in them. Whoever has it can still hand it in: it comes back in the
   * order in which it was sent. What others sent is in the chain again at once.
   */
  async forget(to: { readonly id: Hex; readonly block: bigint }, key: Address): Promise<Hex[]> {
    const { block: head } = await this.head();
    const [gone, others]: [Hex[], Hex[]] = [[], []];
    for (let at = to.block + 1n; at <= head; at++)
      for (const { hash, from } of (await this.client.getBlock({ blockNumber: at, includeTransactions: true })).transactions) {
        const raw = this.raws.get(hash);
        if (raw) (getAddress(from) === key ? gone : others).push(raw);
      }
    this.turned += 1;
    await this.still(async () => {
      await this.tester().revert({ id: to.id });
      await this.dropAll();
    });
    this.saved = [];
    this.turned += 1;
    for (const raw of others) await this.give(raw);
    const { block: now } = await this.head();
    if (now <= head) await this.blocksOn(Number(head - now) + 1);
    return gone;
  }
  private dropAll = () => this.tester().request<{ Parameters?: undefined; ReturnType: null }>({ method: 'anvil_dropAllTransactions' });
  /** Whose transactions hang when they give less than this for their gas. The node keeps them, and no block takes them or what comes behind them. */
  private dear: { readonly key: Address; readonly least: bigint } | null = null;
  private readonly cheap = new Map<number, { readonly raw: Hex; readonly fee: bigint }>();
  hangs(key: Address, least: bigint): void {
    this.dear = { key, least };
  }
  /** It is cheap again, and whatever hung goes in by itself. */
  async flows(): Promise<void> {
    this.dear = null;
    const all = [...this.cheap].toSorted(([a], [b]) => a - b);
    this.cheap.clear();
    await this.costs(0n);
    for (const [, { raw }] of all) await this.give(raw);
  }
  get hanging(): number {
    return this.cheap.size;
  }
  /** Whether it stays outside of the blocks, and what the node answers then. As real nodes do: another one with that number has to give a tenth more. */
  private async tooCheap(raw: Hex): Promise<[boolean, string | null]> {
    const { dear, cheap } = this;
    const signed = z.custom<TransactionSerialized>().parse(raw);
    if (!dear || (await recoverTransactionAddress({ serializedTransaction: signed })) !== dear.key) return [false, null];
    const { nonce = 0, maxFeePerGas: fee = 0n } = parseTransaction(signed);
    const used = await this.client.getTransactionCount({ address: dear.key, blockTag: 'latest' });
    const before = cheap.get(nonce);
    if (nonce < used) return [true, 'nonce too low'];
    if (before?.raw === raw) return [true, 'already known'];
    if (before && fee * 10n < before.fee * 11n) return [true, 'replacement transaction underpriced'];
    if (nonce > used || fee < dear.least) {
      cheap.set(nonce, { raw, fee });
      return [true, null];
    }
    cheap.delete(nonce);
    return [false, null];
  }
  /** What the node says of those that hang: it has them, and counts them among what waits. */
  private async withCheap(calls: Calls, said: z.infer<typeof answers>): Promise<void> {
    const { dear, cheap } = this;
    if (!dear || cheap.size === 0) return;
    for (const { id, method, params = [] } of calls) {
      const one = said.find((x) => x.id === id);
      if (!one) continue;
      if (method === 'eth_getTransactionCount' && params[1] === 'pending' && getAddress(String(params[0])) === dear.key) {
        let next = await this.client.getTransactionCount({ address: dear.key, blockTag: 'latest' });
        while (cheap.has(next)) next += 1;
        one.result = numberToHex(next);
      }
      const its = method === 'eth_getTransactionByHash' ? [...cheap.values()].find(({ raw }) => keccak256(raw) === params[0]) : undefined;
      if (!its) continue;
      const { nonce = 0, to, data = '0x', gas = 0n } = parseTransaction(z.custom<TransactionSerialized>().parse(its.raw));
      const [fee, nothing] = [numberToHex(its.fee), { blockHash: null, blockNumber: null, transactionIndex: null }];
      const about = { hash: params[0], from: dear.key, to, input: data, nonce: numberToHex(nonce), gas: numberToHex(gas) };
      one.result = { ...nothing, ...about, value: '0x0', type: '0x2', gasPrice: fee, maxFeePerGas: fee, maxPriorityFeePerGas: '0x1' };
    }
  }
  /** From now on a block costs this much, until it is said anew. Each block that is nearly empty is an eighth cheaper than the one before. */
  async costs(each: bigint): Promise<void> {
    await this.tester().setNextBlockBaseFeePerGas({ baseFeePerGas: each });
    await this.tester().mine({ blocks: 1 });
    await this.tester().setNextBlockBaseFeePerGas({ baseFeePerGas: each });
  }

  // ---- the judge
  async state(account: Address, block?: bigint): Promise<State> {
    return stateSchema.parse(await this.read('accountOf', [account], block));
  }
  read(functionName: string, args: readonly unknown[], blockNumber?: bigint): Promise<unknown> {
    const at = blockNumber === undefined ? {} : { blockNumber };
    return this.client.readContract({ address: this.deps.keeper, abi, functionName, args, ...at });
  }
  async most(functionName: 'limitOf' | 'capOf', args: readonly unknown[]) {
    const [first, second] = pair.parse(await this.read(functionName, args));
    return { first, second };
  }
  holds(who: Address, blockNumber?: bigint): Promise<bigint> {
    const at = blockNumber === undefined ? {} : { blockNumber };
    return this.client.readContract({ address: this.deps.coin, abi: erc20Abi, functionName: 'balanceOf', args: [who], ...at });
  }
  of = (account: Address): readonly Fact[] => this.facts.filter((one) => one.told.some(({ args }) => args.safe === account));

  /** Reads what is new in the chain, and forgets what isn't in it any more. Every transaction to the contract is held to the rules of its moment. */
  async walk(): Promise<void> {
    const { block: head } = await this.head();
    for (let last = this.blocks.at(-1); last; last = this.blocks.at(-1)) {
      if (last.at <= head && (await this.client.getBlock({ blockNumber: last.at })).hash === last.hash) break;
      this.blocks.pop();
      this.facts = this.facts.filter((one) => one.block !== last?.at);
    }
    for (let at = (this.blocks.at(-1)?.at ?? head - 1n) + 1n; at <= head; at++) {
      const block = rawBlock.parse(await this.client.request({ method: 'eth_getBlockByNumber', params: [numberToHex(at), true] }));
      this.blocks.push({ at, hash: block.hash });
      for (const tx of block.transactions) if (tx.to === this.deps.keeper) await this.take(at, Number(BigInt(block.timestamp)), tx);
    }
  }
  private async take(block: bigint, time: number, tx: z.infer<typeof rawTx>): Promise<void> {
    const { status, logs } = await this.client.getTransactionReceipt({ hash: tx.hash });
    const { functionName: name, args } = decodeFunctionData({ abi, data: tx.input });
    const told = logs
      .filter((log) => getAddress(log.address) === this.deps.keeper)
      .map((log): Told => {
        const event = decodeEventLog({ abi, data: log.data, topics: log.topics });
        const said = z.record(z.string(), z.unknown()).parse(event.args);
        return { name: event.eventName ?? '', args: said, key: `${tx.hash}:${log.logIndex}` };
      });
    const out = logs
      .filter((log) => getAddress(log.address) === this.deps.coin)
      .map((log) => decodeEventLog({ abi: erc20Abi, data: log.data, topics: log.topics }));
    const paid = told.filter((one) => one.name === 'Paid').map(({ args: of }) => [of.safe, of.to, of.amount]);
    // `transfer` is the one way out, and the token itself says what went where.
    const went = out.flatMap((one) => (one.eventName === 'Transfer' ? [[one.args.from, one.args.to, one.args.value]] : []));
    if (String(went) !== String(paid)) throw new Error(`${name} moved ${String(went)}, and says ${String(paid)}`);
    const fact: Fact = {
      block,
      time,
      hash: tx.hash,
      from: tx.from,
      name,
      args: args ?? [],
      data: tx.input,
      ok: status === 'success',
      told,
    };
    if (fact.ok) await this.judged(fact);
    this.facts.push(fact);
  }
  /** What the contract said right before it: after the block before, and after whatever else came first in its own block. */
  private async justBefore(fact: Fact, functionName: string, args: readonly unknown[]): Promise<unknown> {
    const { transactions } = await this.client.getBlock({ blockNumber: fact.block, includeTransactions: true });
    const first = transactions.slice(
      0,
      transactions.findIndex(({ hash }) => hash === fact.hash),
    );
    if (first.length === 0) return this.read(functionName, args, fact.block - 1n);
    // Two blocks can have the same second here, and a newer chain plays none that isn't later than the one before.
    const { timestamp } = await this.client.getBlock({ blockNumber: fact.block - 1n });
    const time = BigInt(fact.time) > timestamp ? BigInt(fact.time) : timestamp + 1n;
    // All of them and with their own gas: money may have come in there, and one that ran out of gas changed nothing.
    const [block] = await this.client.simulateBlocks({
      blockNumber: fact.block - 1n,
      blocks: [
        {
          blockOverrides: { number: fact.block, time },
          calls: [
            ...first.map(({ from, to, input, gas, value }) => ({ account: from, to, data: input, gas, value })),
            { to: this.deps.keeper, data: encodeFunctionData({ abi, functionName, args }) },
          ],
        },
      ],
    });
    const said = block?.calls ?? [];
    const went = await Promise.all(first.map(async ({ hash }) => (await this.client.getTransactionReceipt({ hash })).status));
    if (String(said.slice(0, -1).map(({ status }) => status)) !== String(went.map((status) => (status === 'success' ? status : 'failure'))))
      throw new Error(`block ${fact.block} went another way when it was played again`);
    return decodeFunctionResult({ abi, functionName, data: said.at(-1)?.data ?? '0x' });
  }
  /** Money, and the account itself, only go by a rule that stood when they went. */
  private async judged(fact: Fact): Promise<void> {
    const wrong = (why: string) => new Error(`${fact.name} in block ${fact.block}: ${why}`);
    for (const { name, args } of fact.told) {
      if (!['Paid', 'Left', 'OwnerChanged'].includes(name)) continue;
      const safe = address.parse(args.safe);
      const before = stateSchema.parse(await this.justBefore(fact, 'accountOf', [safe]));
      const rests = fact.time < before.frozenUntil;
      const waited = (): boolean => {
        const mine = this.of(safe);
        const from = mine.findLastIndex(({ told }) =>
          told.some((one) => one.name === 'Stopped' || one.name === 'OwnerChanged' || (one.name === 'OwnerNamed' && one.args.byGuardians)),
        );
        const asked = mine.slice(from + 1).flatMap((one) => (one.data === fact.data ? one.told.filter((x) => x.name === 'Asked') : []));
        const ready = Number(asked.at(-1)?.args.from ?? Infinity);
        return fact.from === before.owner && !rests && fact.time >= ready && fact.time < ready + OPEN;
      };
      if (name === 'OwnerChanged') {
        const claimed = before.byGuardians && before.next === fact.from && fact.time >= before.nextFrom && rests;
        const inherited = before.heir === fact.from && before.heirFrom > 0 && fact.time >= before.heirFrom && !rests;
        const moved = !before.byGuardians && before.next === fact.from && fact.time < before.nextFrom + OPEN;
        if (!claimed && !inherited && !moved) throw wrong('nothing gave them the account');
      } else if (name === 'Left' || fact.name === 'paySlowly') {
        if (!waited()) throw wrong('it didn’t wait, or was stopped');
      } else {
        const [token, to, amount] = [address.parse(args.token), address.parse(args.to), z.bigint().parse(args.amount)];
        if (rests || (fact.from !== before.owner && fact.from !== before.daily)) throw wrong('this key couldn’t pay then');
        const [day] = pair.parse(await this.justBefore(fact, 'limitOf', [safe, token]));
        const [each] = pair.parse(await this.justBefore(fact, 'capOf', [safe, token, to]));
        if (this.spent(safe, { token, since: fact.time - DAY }) + amount > day) throw wrong('more than the limit of a day');
        if (this.spent(safe, { token, since: fact.time - DAY, to }) + amount > each) throw wrong('more than the limit of a day to one');
      }
    }
  }
  /** What `pay` took out from then on. What waited first isn't counted in a day. */
  spent(safe: Address, { token, since, to }: { token: Address; since: number; to?: Address }): bigint {
    return this.of(safe)
      .filter((one) => one.ok && one.name === 'pay' && one.time > since)
      .flatMap((one) => one.told)
      .filter(({ name, args }) => name === 'Paid' && args.token === token && (to === undefined || args.to === to))
      .reduce((sum, { args }) => sum + z.bigint().parse(args.amount), 0n);
  }
  /** What the contract itself would still let out today, worked out from the payments and not asked of it. */
  async left(safe: Address, now: number): Promise<bigint> {
    const { coin } = this.deps;
    const { first } = await this.most('limitOf', [safe, coin]);
    const gone = this.spent(safe, { token: coin, since: (Math.floor(now / PIECE) - 8) * PIECE - 1 });
    return gone < first ? first - gone : 0n;
  }
  /** What waits, by the names the contract gives it at this moment. */
  async waits(safe: Address, now: number): Promise<{ id: Hex; from: number; data: Hex; name: string; args: readonly unknown[] }[]> {
    const { round } = await this.state(safe);
    const cuts = async (token: Address): Promise<bigint> => {
      const under = (key: Address, slot: Hex) => keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'bytes32' }], [key, slot]));
      const slot = under(token, under(safe, numberToHex(4n, { size: 32 })));
      return BigInt((await this.client.getStorageAt({ address: this.deps.keeper, slot })) ?? '0x0');
    };
    const on = async (name: string, args: readonly unknown[]): Promise<Hex> => {
      const nothing = numberToHex(0n, { size: 32 });
      if (name !== 'setLimit' && name !== 'setCap') return nothing;
      const token = address.parse(args[1]);
      if (name === 'setCap') {
        const { first } = await this.most('capOf', [safe, token, args[2]]);
        return keccak256(encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }], [first, await cuts(token)]));
      }
      const wanted = z.object({ perDay: z.bigint(), perPayee: z.bigint() }).parse(args[2]);
      const [day, each] = pair.parse(await this.read('limitOf', [safe, token]));
      const less = (a: bigint, b: bigint) => (a < b ? a : b);
      const low = [less(day, wanted.perDay), less(z.bigint().parse(each), wanted.perPayee)] as const;
      const types = [{ type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }] as const;
      return keccak256(encodeAbiParameters(types, [...low, await cuts(token)]));
    };
    const found = new Map<Hex, { id: Hex; from: number; data: Hex; name: string; args: readonly unknown[] }>();
    for (const one of this.of(safe)) {
      if (!one.told.some(({ name }) => name === 'Asked')) continue;
      const types = [{ type: 'address' }, { type: 'uint256' }, { type: 'bytes32' }, { type: 'bytes' }] as const;
      const id = keccak256(encodeAbiParameters(types, [safe, round, await on(one.name, one.args), one.data]));
      const from = Number(await this.read('readyAt', [id]));
      if (from > 0 && now < from + OPEN) found.set(id, { id, from, data: one.data, name: one.name, args: one.args });
    }
    return [...found.values()];
  }
}
export const nobody = zeroAddress;
