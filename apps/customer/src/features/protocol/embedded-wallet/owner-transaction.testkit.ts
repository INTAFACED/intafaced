/** A network, our service and people with tabs, as the tests of the wallet that opens with a passkey need them. Each can fail in every way that it does. */
import * as viem from 'viem';
import { callWords } from '@intafaced/contracts/protocol-embedded-wallet';
import type { Handed } from './last-sent';
import type { WalletDoor } from './owner-transaction';
import type { ClientFailure, NodeRead } from './provider-client';

export const CHAIN = 11155111;
export const TO = '0x3333333333333333333333333333333333333333';
export type Raw = `0x02${string}`;
export const hex = (value: bigint | number): `0x${string}` => `0x${value.toString(16)}`;
const nonceOf = (raw: Raw): number => viem.parseTransaction(raw).nonce ?? 0;

/** A network with one account that matters. It keeps to what every network does: one transaction for a number, and the same one twice is once. */
export function network(id: number = CHAIN) {
  let mined = new Map<string, Raw>();
  let waiting = new Map<string, Raw>();
  const ever = new Set<string>();
  /** What a dearer one of the same number took the place of. */
  const outbid = new Map<string, Raw>();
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
    /** It answers this, whatever it is asked about a transaction. */
    lies: undefined as unknown,
  };
  /** How many of this account were in after each block, and which block that is. One that is replaced never comes back under its name. */
  let made = 0;
  let sunk = 0;
  const block = (used: number) => ({ used, hash: `0x${(made += 1).toString(16).padStart(64, '0')}` });
  let blocks = [block(0), block(0), block(0), block(0)];
  let old = { mined, waiting, latest: 0, blocks };
  const asked: string[] = [];
  const next = (now: { latest: number; waiting: Map<string, Raw> }): number => {
    const numbers = new Set([...now.waiting.values()].map(nonceOf));
    let n = now.latest;
    while (numbers.has(n)) n += 1;
    return n;
  };
  const read: NodeRead = async (method, params, chainId) => {
    asked.push(method);
    if (at.dead || chainId !== id) return undefined;
    const now = at.behind ? old : { mined, waiting, latest: at.latest, blocks };
    const hash = String(params[0]);
    if (method === 'eth_chainId') return hex(id);
    if (method === 'eth_blockNumber') return hex(now.blocks.length - 1);
    if (method === 'eth_getBlockByNumber') {
      const height = hash === 'latest' ? now.blocks.length - 1 : Number(hash);
      const one = now.blocks[height];
      return one ? { number: hex(height), hash: one.hash } : null;
    }
    if (method === 'eth_getTransactionCount') {
      if (params[1] === 'pending') return hex(next(now));
      const then = params[1] === 'latest' ? now.latest : now.blocks[Number(params[1])]?.used;
      return then === undefined ? undefined : hex(then);
    }
    if (method === 'eth_getTransactionReceipt' || method === 'eth_getTransactionByHash') {
      if (at.lies !== undefined) return at.lies;
      if (method === 'eth_getTransactionReceipt') return now.mined.has(hash) ? { status: '0x1', transactionHash: hash } : null;
      return now.mined.has(hash) || now.waiting.has(hash) ? { hash } : null;
    }
    if (method === 'eth_estimateGas') return at.gas === null ? undefined : hex(at.gas);
    if (method === 'eth_gasPrice') return hex(at.price);
    if (method === 'eth_maxPriorityFeePerGas') return at.tip === null ? undefined : hex(at.tip);
    if (method === 'eth_getBalance') return hex(at.has);
    return undefined;
  };
  const undo = (): void => {
    for (const [hash, raw] of mined) if (!old.mined.has(hash)) waiting.set(hash, raw);
    mined = new Map(old.mined);
    at.latest = old.latest;
    blocks = old.blocks;
    old = { mined, waiting: new Map(waiting), latest: at.latest, blocks };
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
      old = { mined: new Map(mined), waiting: new Map(waiting), latest: at.latest, blocks };
      for (;;) {
        const one = [...waiting].find(
          ([, raw]) => nonceOf(raw) === at.latest && (viem.parseTransaction(raw).maxFeePerGas ?? 0n) >= at.price,
        );
        if (!one) break;
        waiting.delete(one[0]);
        mined.set(...one);
        at.latest += 1;
        at.most = Math.max(at.most, at.latest);
      }
      blocks = [...blocks, block(at.latest)];
    },
    /** Its last block is replaced by one without this wallet: what was in it waits again. */
    undo,
    /** Its last block is replaced by one with the older one of a number, which another node had kept. */
    turns() {
      const newer = [...mined].filter(([hash]) => !old.mined.has(hash));
      const swaps = [...outbid].flatMap(([hash, raw]) => {
        const by = newer.find(([, other]) => nonceOf(other) === nonceOf(raw));
        return by && !mined.has(hash) ? [{ hash, raw, by: by[0] }] : [];
      });
      if (swaps.length === 0) return;
      undo();
      for (const { hash, raw, by } of swaps) {
        waiting.delete(by);
        waiting.set(hash, raw);
      }
      this.mine();
    },
    /** So many of its last blocks are replaced, and what was in them is only in the newest one now. */
    sinks(deep: number) {
      const used = blocks.at(-1 - deep)?.used ?? 0;
      const moved = [...mined].filter(([, raw]) => nonceOf(raw) >= used);
      blocks = [...blocks.slice(0, -deep), ...Array.from({ length: deep - 1 }, () => block(used)), block(at.latest)];
      const before = new Map([...mined].filter(([, raw]) => nonceOf(raw) < used));
      old = { mined: before, waiting: new Map([...waiting, ...moved]), latest: used, blocks: blocks.slice(0, -1) };
      sunk += 1;
    },
    /** How often that happened. */
    get sunk() {
      return sunk;
    },
    /** It lost everything that waits. */
    forget() {
      waiting = new Map();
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
}
/** So long a press may take from when it is opened until it is handed in. */
export const OPEN_MS = 10 * 60_000;

/**
 * Our service as `svc-protocol` does it. A press that is open has a row, and it is either handed in or closed, only once and in the same step that answers. It is written down as handed in before the network gets anything, and taken back only for what surely never went.
 */
export function ourService(chain: Network, wallet: string, now: () => number, id: number = CHAIN) {
  type Does = 'takes' | 'refuses' | 'dies after' | 'dies before' | 'is late';
  const service = {
    /** What it does with what is asked of it: it does it, turns it away, does it and says nothing, never hears of it, or does it when nobody waits any more. */
    does: 'takes' as Does,
    may: null as Awaited<ReturnType<WalletDoor['maySign']>>,
    slow: null as Promise<void> | null,
    away: false,
  };
  let notes: Handed[] = [];
  /** What is closed has no row any more. */
  const rows = new Map<string, { readonly press: PressRow; readonly at: number; is: 'open' | 'handed in' }>();
  const counted: Parameters<WalletDoor['maySign']>[0][] = [];
  const handed: string[] = [];
  const late: (() => void)[] = [];
  const isTheirs = (of: string): boolean => of.toLowerCase() === wallet.toLowerCase();
  const tells = (from: number): readonly Handed[] => notes.filter(({ nonce }) => nonce >= from);
  const closes = (which: (press: PressRow) => boolean): void => {
    for (const [of, { press, is }] of rows) if (is === 'open' && which(press)) rows.delete(of);
  };
  const opens = (press: PressRow): void => {
    closes((one) => one.nonce === press.nonce && one.id !== press.id);
    if (!rows.has(press.id)) rows.set(press.id, { press, at: now(), is: 'open' });
  };
  const shuts = (press: PressRow): { isOut: boolean } => {
    const isSame = (one: { readonly nonce: number; readonly call: string | null }): boolean =>
      one.nonce === press.nonce && (press.call === null || one.call === null || one.call === press.call);
    closes((one) => one.id === press.id || isSame(one));
    return { isOut: notes.some(isSame) };
  };
  const give = (press: string, signed: string): Gave => {
    const { to, value = 0n, data = '0x', nonce = 0, maxFeePerGas = 0n, maxPriorityFeePerGas = 0n } = viem.parseTransaction(signed as Raw);
    const hash = viem.keccak256(signed as Raw);
    const call = viem.keccak256(viem.stringToHex(callWords({ chainId: id, to: to!, value, data })));
    const isFirst = !notes.some((one) => one.hash === hash);
    if (isFirst) {
      const row = rows.get(press);
      if (row?.is !== 'open' || row.press.nonce !== nonce || row.press.call !== call || now() - row.at > OPEN_MS)
        return { is: 'no', failure: 'in_doubt' };
      row.is = 'handed in';
      notes = [{ hash, nonce, call, to: to!, maxFeePerGas, maxPriorityFeePerGas, at: now() }, ...notes];
    }
    if (chain.at.dead) return { is: 'unknown' };
    const said = chain.take(signed);
    if (said === null) return { is: 'sent' };
    const little = /underpriced|less than block base fee/.test(said);
    if (!little && !/insufficient funds/.test(said)) return { is: 'unknown' };
    if (isFirst) {
      notes = notes.filter((one) => one.hash !== hash);
      rows.delete(press);
    }
    return { is: 'no', failure: little ? 'fee_rose' : 'chain' };
  };
  /** Null: nobody hears an answer. */
  const answers = <T>(does: () => T): T | null => {
    if (service.away || service.does === 'dies before' || service.does === 'refuses') return null;
    if (service.does === 'is late') return (late.push(does), null);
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
      return isTheirs(press.wallet) ? answers(() => (opens(press), tells(from))) : null;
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
