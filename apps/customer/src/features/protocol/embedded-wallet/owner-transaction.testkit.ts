/** A network, our service and people with tabs, as the tests of the wallet that opens with a passkey need them. Each can fail in every way that it does. */
import * as viem from 'viem';
import { callWords } from '@intafaced/contracts/protocol-embedded-wallet';
import type { Handed } from './last-sent';
import type { WalletDoor } from './owner-transaction';
import type { NodeRead } from './provider-client';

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
  /** How many of this account were in after each block. */
  let blocks = [0, 0, 0, 0];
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
    if (method === 'eth_getTransactionCount') {
      if (params[1] === 'pending') return hex(next(now));
      const then = params[1] === 'latest' ? now.latest : now.blocks[Number(params[1])];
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
    usedBelow: (deep: number): number => blocks.at(-1 - deep) ?? 0,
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
      blocks = [...blocks, at.latest];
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
    /** It lost everything that waits. */
    forget() {
      waiting = new Map();
    },
  };
}
export type Network = ReturnType<typeof network>;

/** What was said not to have been sent is closed first: what was pressed before that and arrives later is turned away. */
export interface Closes extends Omit<WalletDoor, 'handIn' | 'close'> {
  /** `call`: null closes every payment of that number. What is on the list already isn't closed. */
  close(chainId: number, which: { nonce: number; call: string | null }): Promise<Tells | null>;
  /** `closed`: how far the closing had got when this press heard what is out. `came`: whether this try brought it there, answered or not. */
  handIn(chainId: number, signed: string, closed?: number, came?: (isTaken: boolean) => void): ReturnType<WalletDoor['handIn']>;
}
type Tells = NonNullable<Awaited<ReturnType<WalletDoor['handedIn']>>> & { readonly closed: number };

/**
 * Our service as `svc-protocol` does it: it notes before the network gets anything, takes the note back only for what surely never went, and answers with
 * a reason only then.
 */
export function ourService(chain: Network, wallet: string, now: () => number, id: number = CHAIN) {
  type Does = 'takes' | 'refuses' | 'dies after' | 'dies before' | 'is late';
  const service = {
    /** What it does with what is handed in: takes it, turns it away, takes it and says nothing, never gets it, or gets it when nobody waits any more. */
    does: 'takes' as Does,
    may: null as Awaited<ReturnType<WalletDoor['maySign']>>,
    slow: null as Promise<void> | null,
    away: false,
  };
  let notes: Handed[] = [];
  const counted: Parameters<WalletDoor['maySign']>[0][] = [];
  const handed: string[] = [];
  const late: (() => void)[] = [];
  const closings: { readonly nonce: number; readonly call: string | null }[] = [];
  // It tells the last twenty.
  const tells = (): Tells => ({ wallet, handed: notes.slice(0, 20), closed: closings.length });
  const closes = (which: { nonce: number; call: string | null }): void => {
    const isOut = notes.some((one) => one.nonce === which.nonce && (which.call === null || one.call === which.call));
    if (!isOut) closings.push(which);
  };
  /** `closed`: how many were closed when whoever gives it was told what is out. */
  const give = (signed: string, closed: number): Awaited<ReturnType<WalletDoor['handIn']>> => {
    const tx = viem.parseTransaction(signed as Raw);
    const hash = viem.keccak256(signed as Raw);
    const first = !notes.some((one) => one.hash === hash);
    const { to, value = 0n, data = '0x', nonce = 0, maxFeePerGas = 0n, maxPriorityFeePerGas = 0n } = tx;
    const call = viem.keccak256(viem.stringToHex(callWords({ chainId: id, to: to!, value, data })));
    if (first && closings.slice(closed).some((one) => one.nonce === nonce && (one.call === null || one.call === call)))
      return { is: 'no', failure: 'chain' };
    if (first) notes = [{ hash, nonce, call, to: to!, maxFeePerGas, maxPriorityFeePerGas, at: now() }, ...notes];
    if (chain.at.dead) return { is: 'unknown' };
    const said = chain.take(signed);
    if (said === null) return { is: 'sent' };
    const little = /underpriced|less than block base fee/.test(said);
    if (!little && !/insufficient funds/.test(said)) return { is: 'unknown' };
    if (first) notes = notes.filter((one) => one.hash !== hash);
    return { is: 'no', failure: little ? 'fee_rose' : 'chain' };
  };
  const door: Closes = {
    async maySign(what) {
      counted.push(what);
      if (service.slow) await service.slow;
      return service.away ? 'down' : service.may;
    },
    async handedIn() {
      return service.away ? null : tells();
    },
    async close(_chain, which) {
      if (service.away || service.does === 'dies before') return null;
      if (service.does === 'is late') {
        late.push(() => closes(which));
        return null;
      }
      closes(which);
      return service.does === 'dies after' ? null : tells();
    },
    async handIn(_chain, signed, closed = 0, came = () => {}) {
      handed.push(signed);
      const gives = () => {
        const hash = viem.keccak256(signed as Raw);
        // Somebody else may have brought the very same one there before.
        const isNew = !notes.some((one) => one.hash === hash) || !chain.ever.has(hash);
        const answer = give(signed, closed);
        came(isNew && answer.is !== 'no');
        return answer;
      };
      if (service.does === 'is late' && !service.away) return (late.push(gives), { is: 'unknown' });
      if (service.does === 'refuses') return (came(false), { is: 'no', failure: 'chain' });
      if (service.away || service.does === 'dies before') return (came(false), { is: 'unknown' });
      const answer = gives();
      return service.does === 'takes' ? answer : { is: 'unknown' };
    },
  };
  return {
    service,
    door,
    counted,
    handed,
    notes: () => notes,
    /** What was on its way to it all the time gets there now. */
    arrives() {
      for (const one of late.splice(0)) one();
    },
  };
}
