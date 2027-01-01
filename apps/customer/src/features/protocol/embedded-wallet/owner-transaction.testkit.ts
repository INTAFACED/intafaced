/** A network, our service and people with tabs, as the tests of the wallet that opens with a passkey need them. Each can fail in every way that it does. */
import * as viem from 'viem';
import { callWords } from '@intafaced/contracts/protocol-embedded-wallet';
import type { Handed } from './last-sent';
import type { WalletDoor } from './owner-transaction';
import type { ClientFailure, NodeRead } from './provider-client';

export const CHAIN = 11155111;
export const TO = '0x3333333333333333333333333333333333333333';
/** What our service knows as a stop for protected money by reading it. */
export const STOP = '0x5709ed00';
export type Raw = `0x02${string}`;
export const hex = (value: bigint | number): `0x${string}` => `0x${value.toString(16)}`;
const nonceOf = (raw: Raw): number => viem.parseTransaction(raw).nonce ?? 0;

/** One block: how many of the account were in after it, and which of its transactions it has. One that is replaced never comes back under its name. */
interface Block {
  readonly used: number;
  readonly hash: string;
  readonly has: readonly string[];
}
interface Chain {
  readonly mined: Map<string, Raw>;
  readonly waiting: Map<string, Raw>;
  readonly latest: number;
  readonly blocks: readonly Block[];
}

/**
 * A network with one account that matters. It keeps to what every network does: one transaction for a number, and the same one twice is once. `wallet`: its
 * address. Without it the signature tells whose a transaction is.
 */
/** So many blocks lie on top of one that is there for good. */
const FINAL = 4;
export function network(id: number = CHAIN, wallet?: string) {
  let mined = new Map<string, Raw>();
  let waiting = new Map<string, Raw>();
  const ever = new Set<string>();
  /** What another one of the same number took the place of. */
  const outbid = new Map<string, Raw>();
  /** What it lost. Each of them is still signed, and anybody can hand it in once more. */
  const lost = new Map<string, Raw>();
  /** The node never takes these, and says so in words that nobody knows. */
  const barred = new Set<string>();
  const at = {
    latest: 0,
    /** So many were in blocks at some time, also in one that was replaced. */
    most: 0,
    price: 10n ** 9n,
    tip: (10n ** 8n) as bigint | null,
    gas: 50_000n as bigint | null,
    has: 10n ** 18n,
    dead: false,
    /** It answers as it was before the last block. */
    behind: false,
    /** So many of this account it thinks are waiting that nobody ever sent. */
    tooMany: 0,
    /** It answers this, whatever it is asked about a transaction. A function gets what is true. */
    lies: undefined as unknown,
    /** It turns away what it gets, in words that nobody knows. `for good`: that very one also later on. */
    odd: null as 'for now' | 'for good' | null,
  };
  let made = 0;
  let sunk = 0;
  const block = (used: number, has: readonly string[] = []): Block => ({
    used,
    hash: `0x${(made += 1).toString(16).padStart(64, '0')}`,
    has,
  });
  let blocks: readonly Block[] = [block(0), block(0), block(0), block(0)];
  const save = (): Chain => ({ mined: new Map(mined), waiting: new Map(waiting), latest: at.latest, blocks });
  let old = save();
  const asked: string[] = [];
  const next = (now: Pick<Chain, 'latest' | 'waiting'>): number => {
    const numbers = new Set([...now.waiting.values()].map(nonceOf));
    let n = now.latest;
    while (numbers.has(n)) n += 1;
    return n;
  };
  const senderOf = async (raw: Raw): Promise<string> =>
    (wallet ?? (await viem.recoverTransactionAddress({ serializedTransaction: raw }))).toLowerCase();
  const read: NodeRead = async (method, params, chainId) => {
    asked.push(method);
    if (at.dead || chainId !== id) return undefined;
    const now: Chain = at.behind ? old : { mined, waiting, latest: at.latest, blocks };
    const hash = String(params[0]);
    /** One block of its chain at a time is ever replaced here, so this one stays. */
    const final = Math.max(now.blocks.length - 1 - FINAL, 0);
    if (method === 'eth_chainId') return hex(id);
    if (method === 'eth_blockNumber') return hex(now.blocks.length - 1);
    if (method === 'eth_getBlockByNumber') {
      const height = hash === 'latest' ? now.blocks.length - 1 : hash === 'finalized' ? final : Number(hash);
      const one = now.blocks[height];
      return one ? { number: hex(height), hash: one.hash, parentHash: now.blocks[height - 1]?.hash ?? `0x${'0'.repeat(64)}` } : null;
    }
    if (method === 'eth_getTransactionCount') {
      if (params[1] === 'pending') return hex(next(now) + at.tooMany);
      const asked = params[1];
      const isHash = typeof asked === 'object' && asked !== null && 'blockHash' in asked;
      const one = isHash
        ? now.blocks.find(({ hash }) => hash === asked.blockHash)
        : now.blocks[asked === 'finalized' ? final : Number(asked)];
      const then = asked === 'latest' ? now.latest : one?.used;
      return then === undefined ? undefined : hex(then);
    }
    if (method === 'eth_getTransactionReceipt' || method === 'eth_getTransactionByHash') {
      const raw = now.mined.get(hash) ?? now.waiting.get(hash);
      const height = now.blocks.findIndex(({ has }) => has.includes(hash));
      const lies = at.lies;
      const place = height < 0 ? { blockNumber: null, blockHash: null } : { blockNumber: hex(height), blockHash: now.blocks[height]!.hash };
      const isReceipt = method === 'eth_getTransactionReceipt';
      const said =
        !raw || (isReceipt && height < 0)
          ? null
          : isReceipt
            ? { transactionHash: hash, ...place, from: await senderOf(raw), status: '0x1' }
            : { hash, ...place, from: await senderOf(raw), nonce: hex(nonceOf(raw)) };
      return typeof lies === 'function' ? lies(said) : lies === undefined ? said : lies;
    }
    if (method === 'eth_estimateGas') return at.gas === null ? undefined : hex(at.gas);
    if (method === 'eth_gasPrice') return hex(at.price);
    if (method === 'eth_maxPriorityFeePerGas') return at.tip === null ? undefined : hex(at.tip);
    if (method === 'eth_getBalance') return hex(at.has);
    return undefined;
  };
  /** What was in the blocks from there on isn't in one any more. */
  const without = (deep: number) => {
    const under = blocks.slice(0, blocks.length - deep);
    const used = under.at(-1)?.used ?? 0;
    const out = [...mined].filter(([, raw]) => nonceOf(raw) >= used);
    return { under, used, out, still: new Map([...mined].filter(([, raw]) => nonceOf(raw) < used)) };
  };
  const undo = (): void => {
    for (const [hash, raw] of mined) if (!old.mined.has(hash)) waiting.set(hash, raw);
    mined = new Map(old.mined);
    at.latest = old.latest;
    blocks = old.blocks;
    old = save();
  };
  return {
    at,
    asked,
    read,
    /** Every one that it ever took. */
    ever,
    /** How many of this account were in when `deep` fewer blocks were there. */
    usedBelow: (deep: number): number => blocks.at(-1 - deep)?.used ?? 0,
    get mined() {
      return mined;
    },
    get waiting() {
      return waiting;
    },
    /** Null: it has it. Else what a node says. */
    take(raw: string): string | null {
      const hash = viem.keccak256(raw as Raw);
      if (mined.has(hash) || waiting.has(hash)) return null;
      const one = viem.parseTransaction(raw as Raw);
      const nonce = one.nonce ?? 0;
      if (at.odd === 'for good') barred.add(hash);
      if (at.odd || barred.has(hash)) return 'the pool has no room for it';
      if (nonce < at.latest) return 'nonce too low';
      if ((one.maxFeePerGas ?? 0n) < at.price) return 'max fee per gas less than block base fee';
      if ((one.gas ?? 0n) * (one.maxFeePerGas ?? 0n) + (one.value ?? 0n) > at.has) return 'insufficient funds for gas * price + value';
      const there = [...waiting].find(([, other]) => nonceOf(other) === nonce);
      if (there) {
        const other = viem.parseTransaction(there[1]);
        const more = (a = 0n, b = 0n) => a * 10n >= b * 11n;
        if (!more(one.maxFeePerGas, other.maxFeePerGas) || !more(one.maxPriorityFeePerGas, other.maxPriorityFeePerGas))
          return 'replacement transaction underpriced';
        waiting.delete(there[0]);
        outbid.set(...there);
      }
      waiting.set(hash, raw as Raw);
      ever.add(hash);
      return null;
    },
    mine() {
      old = save();
      const has: string[] = [];
      for (;;) {
        const one = [...waiting].find(
          ([, raw]) => nonceOf(raw) === at.latest && (viem.parseTransaction(raw).maxFeePerGas ?? 0n) >= at.price,
        );
        if (!one) break;
        waiting.delete(one[0]);
        mined.set(...one);
        has.push(one[0]);
        at.latest += 1;
        at.most = Math.max(at.most, at.latest);
      }
      blocks = [...blocks, block(at.latest, has)];
    },
    /** Its last block is replaced by one without this wallet: what was in it waits again. */
    undo,
    /** Its last block is replaced by one with the older one of a number, which another node had kept. */
    turns() {
      const newer = [...mined].filter(([hash]) => !old.mined.has(hash));
      const numbers = new Set<number>();
      const swaps = [...outbid].flatMap(([hash, raw]) => {
        const by = newer.find(([, other]) => nonceOf(other) === nonceOf(raw));
        // Of those with one number only one can come instead.
        if (!by || mined.has(hash) || numbers.has(nonceOf(raw))) return [];
        numbers.add(nonceOf(raw));
        return [{ hash, raw, by }];
      });
      if (swaps.length === 0) return;
      undo();
      for (const { hash, raw, by } of swaps) {
        waiting.delete(by[0]);
        outbid.set(...by);
        waiting.set(hash, raw);
      }
      this.mine();
    },
    /** So many of its last blocks are replaced, and what was in them is only in the newest one now. */
    sinks(deep: number) {
      const { under, used, out, still } = without(deep);
      const has = out.map(([hash]) => hash);
      blocks = [...under, ...Array.from({ length: deep - 1 }, () => block(used)), block(at.latest, has)];
      old = { mined: still, waiting: new Map([...waiting, ...out]), latest: used, blocks: blocks.slice(0, -1) };
      sunk += 1;
    },
    /** Its head goes back by so many blocks. What is in the block that is the last one now has nothing on it any more, and that block can be replaced too. */
    goesBack(deep: number) {
      const { under, used, out, still } = without(deep);
      for (const one of out) waiting.set(...one);
      [blocks, mined, at.latest] = [under, still, used];
      const last = without(1);
      old = { mined: last.still, waiting: new Map([...waiting, ...last.out]), latest: last.used, blocks: last.under };
      sunk += 1;
    },
    /**
     * Another chain wins for a while: from `deep` blocks ago on it has another one of each number, where there is one, and that only in the last block but one.
     * What comes back lets the first chain win again, with the very blocks that it had.
     */
    forks(deep: number): () => void {
      const first = save();
      const { under, used, out, still } = without(deep);
      const others = out.map((one) => [...outbid].find(([hash, raw]) => !mined.has(hash) && nonceOf(raw) === nonceOf(one[1])) ?? one);
      const has = others.map(([hash]) => hash);
      const latest = used + others.length;
      mined = new Map([...still, ...others]);
      for (const [hash] of others) waiting.delete(hash);
      at.latest = latest;
      const empty = Array.from({ length: Math.max(deep - 2, 0) }, () => block(used));
      blocks = [...under, ...empty, block(latest, has), block(latest)];
      old = { mined: still, waiting: new Map([...waiting, ...others]), latest: used, blocks: blocks.slice(0, -2) };
      sunk += 1;
      return () => {
        for (const [hash, raw] of waiting) if (!first.waiting.has(hash) && nonceOf(raw) >= first.latest) first.waiting.set(hash, raw);
        ({ mined, waiting, blocks } = { ...first, mined: new Map(first.mined), waiting: new Map(first.waiting) });
        at.latest = first.latest;
        old = save();
        sunk += 1;
      };
    },
    /** How often so many blocks were replaced at once. */
    get sunk() {
      return sunk;
    },
    /** It lost everything that waits. */
    forget() {
      for (const one of waiting) lost.set(...one);
      waiting = new Map();
    },
    /** Another node had kept what this one lost, and hands in whatever can still go. Says how many that were. */
    comesBack(): number {
      const back = [...lost].filter(
        ([hash, raw]) =>
          !mined.has(hash) && nonceOf(raw) >= at.latest && ![...waiting.values()].some((other) => nonceOf(other) === nonceOf(raw)),
      );
      lost.clear();
      for (const one of back) waiting.set(...one);
      return back.length;
    },
  };
}
export type Network = ReturnType<typeof network>;

/** One press of a payment, as our service keeps it. `call` null: it couldn't be read. */
export interface PressRow {
  readonly id: string;
  readonly wallet: string;
  readonly nonce: number;
  readonly call: string | null;
}
type Gave = { is: 'sent' } | { is: 'no'; failure: ClientFailure } | { is: 'unknown' };
/** What the sender asks of our service. `came`, for whoever looks on: whether this try brought it there, answered or not. */
export interface Door {
  maySign: WalletDoor['maySign'];
  handedIn(chainId: number, wallet: string, from: number): Promise<readonly Handed[] | null>;
  open(chainId: number, press: PressRow, from: number): Promise<readonly Handed[] | null>;
  handIn(chainId: number, id: string, signed: string, came?: (isTaken: boolean) => void): Promise<Gave>;
  close(chainId: number, press: PressRow): Promise<{ isOut: boolean } | null>;
  again(chainId: number, wallet: string): Promise<void>;
}
/** So long a press may take from when it is opened until it is handed in. */
export const OPEN_MS = 10 * 60_000;

/**
 * Our service as `svc-protocol` does it. A press has one row for good: open, handed in or closed, and it is handed in or closed only once, in the same step
 * that answers. What is closed is never open again. It is written down as handed in before the network gets anything, and closed when it surely never went.
 */
export function ourService(chain: Network, wallet: string, now: () => number, id: number = CHAIN) {
  type Does = 'takes' | 'refuses' | 'dies after' | 'dies before' | 'is late';
  const service = {
    /** What it does with what is asked of it: it does it, turns it away, does it and says nothing, never hears of it, or does it when nobody waits any more. */
    does: 'takes' as Does,
    may: null as Awaited<ReturnType<WalletDoor['maySign']>>,
    slow: null as Promise<void> | null,
    away: false,
    /** Whatever carries the requests brings each of them a second time, later on. */
    twice: false,
  };
  let notes: Handed[] = [];
  const rows = new Map<string, { readonly press: PressRow; readonly at: number; is: 'open' | 'handed in' | 'closed' }>();
  /** As it was signed: what the network lost goes in again exactly so. */
  const raws = new Map<string, string>();
  const counted: Parameters<WalletDoor['maySign']>[0][] = [];
  const handed: string[] = [];
  const late: (() => void)[] = [];
  const isTheirs = (of: string): boolean => of.toLowerCase() === wallet.toLowerCase();
  const tells = (from: number): readonly Handed[] => notes.filter(({ nonce }) => nonce >= from);
  const closes = (which: (press: PressRow) => boolean): void => {
    for (const row of rows.values()) if (row.is === 'open' && which(row.press)) row.is = 'closed';
  };
  /** One that it knows already stays what it is. False: that one is over. */
  const opens = (press: PressRow): boolean => {
    const known = rows.get(press.id);
    if (known) return known.is !== 'closed';
    closes((one) => one.nonce === press.nonce);
    rows.set(press.id, { press, at: now(), is: 'open' });
    return true;
  };
  /** Also one that it never saw. Where nobody could read what it does, it closes only that one, and any other of its number may be it. */
  const shuts = (press: PressRow): { isOut: boolean } => {
    if (!rows.has(press.id)) rows.set(press.id, { press, at: now(), is: 'closed' });
    const isIts = (one: PressRow): boolean =>
      one.id === press.id || (one.nonce === press.nonce && (press.call === null || one.call === press.call));
    closes((one) => one.id === press.id || (press.call !== null && isIts(one)));
    return {
      isOut: [...rows.values()].some((row) => row.is !== 'closed' && isIts(row.press) && (row.is !== 'open' || now() - row.at < OPEN_MS)),
    };
  };
  const give = (press: string, signed: string): Gave => {
    const { to, value = 0n, data = '0x', nonce = 0, maxFeePerGas = 0n, maxPriorityFeePerGas = 0n } = viem.parseTransaction(signed as Raw);
    const hash = viem.keccak256(signed as Raw);
    const call = viem.keccak256(viem.stringToHex(callWords({ chainId: id, to: to!, value, data })));
    const isFirst = !notes.some((one) => one.hash === hash);
    if (isFirst) {
      // A stop needs no press that is open, and nothing that waits for its number comes after it.
      if (data === STOP) {
        closes((one) => one.nonce === nonce);
        rows.set(press, { press: { id: press, wallet, nonce, call }, at: now(), is: 'open' });
      }
      const row = rows.get(press);
      if (row?.is !== 'open' || row.press.nonce !== nonce || row.press.call !== call || now() - row.at >= OPEN_MS)
        return { is: 'no', failure: 'in_doubt' };
      // By what is in blocks as our service counts it, whatever the page thinks.
      if (data !== STOP && notes.some((one) => one.call === call && one.nonce !== nonce && one.nonce >= chain.at.latest))
        return { is: 'no', failure: 'twice' };
      row.is = 'handed in';
      raws.set(hash, signed);
      notes = [{ hash, nonce, call, to: to!, maxFeePerGas, maxPriorityFeePerGas, at: now() }, ...notes];
    }
    if (chain.at.dead) return { is: 'unknown' };
    const said = chain.take(signed);
    if (said === null) return { is: 'sent' };
    const little = /underpriced|less than block base fee/.test(said);
    if (!little && !/insufficient funds/.test(said)) return { is: 'unknown' };
    if (isFirst) {
      notes = notes.filter((one) => one.hash !== hash);
      for (const row of rows.values()) if (row.press.id === press) row.is = 'closed';
    }
    return { is: 'no', failure: little ? 'fee_rose' : 'chain' };
  };
  /** Null: nobody hears an answer. */
  const answers = <T>(does: () => T): T | null => {
    if (service.away || service.does === 'dies before' || service.does === 'refuses') return null;
    if (service.does === 'is late') return (late.push(does), null);
    if (service.twice) late.push(does);
    const answer = does();
    return service.does === 'dies after' ? null : answer;
  };
  const door: Door = {
    async maySign(what) {
      counted.push(what);
      if (service.slow) await service.slow;
      return service.away ? 'down' : service.may;
    },
    async handedIn(_chain, of, from) {
      return service.away || !isTheirs(of) ? null : tells(from);
    },
    async open(_chain, press, from) {
      return isTheirs(press.wallet) ? answers(() => (opens(press) ? tells(from) : null)) : null;
    },
    async close(_chain, press) {
      return isTheirs(press.wallet) ? answers(() => shuts(press)) : null;
    },
    async handIn(_chain, press, signed, came = () => {}) {
      handed.push(signed);
      if (service.does === 'refuses' && !service.away) return (came(false), { is: 'no', failure: 'chain' });
      if (service.away || service.does === 'dies before') came(false);
      const gave = answers(() => {
        const hash = viem.keccak256(signed as Raw);
        // Somebody else may have brought the very same one there before.
        const isNew = !notes.some((one) => one.hash === hash) || !chain.ever.has(hash);
        const answer = give(press, signed);
        came(isNew && answer.is !== 'no');
        return answer;
      });
      return gave ?? { is: 'unknown' };
    },
    /** The newest of each number that the node hasn't got, the lowest first. None whose number somebody is at a press for. */
    async again(_chain, of) {
      if (!isTheirs(of)) return;
      answers(() => {
        const isPressed = (nonce: number): boolean =>
          [...rows.values()].some((row) => row.is === 'open' && row.press.nonce === nonce && now() - row.at < OPEN_MS);
        const last = tells(chain.at.latest).filter((one, at, all) => all.findIndex(({ nonce }) => nonce === one.nonce) === at);
        for (const { hash, nonce } of [...last].sort((a, b) => a.nonce - b.nonce))
          if (!chain.at.dead && !isPressed(nonce)) chain.take(raws.get(hash)!);
      });
    },
  };
  return {
    service,
    door,
    counted,
    handed,
    notes: () => notes,
    rows: () => [...rows.values()].map(({ press, is }) => ({ ...press, is })),
    /** What was on its way to it all the time gets there now. */
    arrives() {
      for (const one of late.splice(0)) one();
    },
  };
}
