/**
 * What became of a number of somebody's wallet, and whether the next thing may leave it. There is one answer to each of the two, for the wallet that we made
 * and for one that they brought. Every sender asks here, and so does every sentence that says whether money moved: nobody else reads how many the wallet
 * has sent, or a receipt (`one-place.test.ts`).
 */
import { callWords } from '@intafaced/contracts/protocol-embedded-wallet';
import {
  blockAt,
  DEEP,
  isUnder,
  landed,
  quantityOf,
  settledBlock,
  type AskNetwork,
  type Block,
  type Landed,
} from '@intafaced/contracts/in-a-block';
import { withRoom, type Handed } from './last-sent';
import { lostWords } from './owner-words';
import type { SendResult } from './provider-client';

export { landed } from '@intafaced/contracts/in-a-block';

/** Undefined: nobody answered. Null is the network's own word that there is nothing. */
export type Asks = (method: string, params: unknown[]) => Promise<unknown>;
export interface Called {
  readonly chainId: number;
  readonly to: string;
  readonly value: string;
  readonly data: string;
}
export type Fate =
  /** It is in a block and did what it says. `hash` is null where only what it does is there to see. */
  | { readonly is: 'done'; readonly hash: string | null; readonly block: number | null }
  /** The network turned it down for good. Only its fee is gone. */
  | { readonly is: 'turned down'; readonly hash: string }
  /**
   * It is on its way, or nobody can say. It may go through, so nobody hears that it didn't. `nonce`: the number it really has, where the wallet took another
   * one. `again`: the very same one may be handed in once more under its number. `until`: before that nothing else takes its number. `isDown`: a block
   * turned it down, and that isn't over yet.
   */
  | {
      readonly is: 'waits';
      readonly hash: string | null;
      readonly nonce?: number;
      readonly words: string | null;
      readonly until?: number;
      readonly again?: true;
      readonly isDown?: true;
    }
  /** Only of a wallet that they brought: the network knows nothing of it, and its number is free. Whatever takes that number next rules it out. */
  | { readonly is: 'unseen' }
  /** It never left, and our service closed it. */
  | { readonly is: 'never' }
  /** Another one has its number, too deep to be taken back, and of a wallet that they brought none after it does the same. */
  | { readonly is: 'replaced' };

export interface Asked {
  /** The number that it was given. Null: only the network's word on its hash is asked for. */
  readonly nonce: number | null;
  readonly hash?: string | null;
  /** Whether what it does is there to see. Null: the network didn't say. */
  readonly there?: () => Promise<boolean | null>;
  /** `there` reads what a contract wrote down about it for good. So "it isn't there" counts where nobody can read the wallet's own numbers any more. */
  readonly written?: true;
  /** Only by its hash, as in the first moments after it left, when a network may not know it yet. */
  readonly soon?: boolean;
  /** What it does would count twice under another number. So it is over only once the network itself calls the block final that has its number. */
  readonly final?: boolean;
}

const waits = (hash: string | null, words: string | null = null): Extract<Fate, { is: 'waits' }> => ({ is: 'waits', hash, words });
const TAKEN = 'The network took a payment from your wallet at that moment, so it most likely went out.';

const told = (at: Exclude<Landed, { is: 'unseen' }>, hash: string): Fate =>
  at.is === 'done'
    ? { is: 'done', hash, block: at.block === null ? null : Number(at.block) }
    : at.is === 'failed'
      ? { is: 'turned down', hash }
      : { ...waits(hash), ...(at.nonce === null ? {} : { nonce: at.nonce }), ...(at.isDown ? { isDown: true } : {}) };

/** What the network says of that one transaction, and nothing beyond it. */
export async function fateByHash(ask: Asks, hash: string): Promise<Fate> {
  const at = await landed(ask, hash);
  return at && at.is !== 'unseen' ? told(at, hash) : waits(hash);
}

/** Whether it is there for good: it did what it says, in a block that nothing takes back any more. False also where nobody could say. */
export async function staysIn(ask: Asks, hash: string): Promise<boolean> {
  const at = await landed(ask, hash);
  return at?.is === 'done' && at.block !== null && (await isUnder(ask, at.block, at.blockHash));
}

/** MetaMask says how many are on their way as a plain number, where a network writes `0x…`. */
const countOf = async (ask: Asks, address: string, at: string | { readonly blockHash: string }): Promise<bigint | null> => {
  const said = await ask('eth_getTransactionCount', [address, at]);
  return typeof said === 'number' && Number.isSafeInteger(said) && said >= 0 ? BigInt(said) : quantityOf(said);
};
const heightOf = (height: bigint): string => `0x${height.toString(16)}`;

/**
 * How many of this wallet are in blocks that nothing takes back. Null: nobody could say. `under`: asked through our service, whose nodes can be asked of one
 * very block. Not every wallet that somebody brought can be.
 */
async function settledOf(ask: Asks, address: string, under?: Block): Promise<bigint | null> {
  const top = under ?? (await blockAt(ask, 'latest'));
  const at = top && (await settledBlock(ask, top));
  if (at === 'none') return 0n;
  const count = at && (await countOf(ask, address, under ? { blockHash: at.hash } : heightOf(at.height)));
  // It was counted in that very block, so it still has to stand there afterwards.
  return at && (await isUnder(ask, at.height, at.hash)) ? count : null;
}
/**
 * The same of a wallet that they brought, for what leaves next. On a real network it takes a quarter of an hour until a block is final, and whoever paid a
 * moment ago would wait as long with the next payment. So here the last blocks are enough. Nobody is told by it that something never comes.
 */
async function nearlySettledOf(ask: Asks, address: string, top: Block): Promise<bigint | null> {
  return top.height < DEEP ? 0n : countOf(ask, address, heightOf(top.height - DEEP));
}

interface Found {
  readonly hash: string;
  readonly nonce: bigint;
  readonly call: Omit<Called, 'chainId'>;
  readonly height: bigint;
  readonly blockHash: string;
}
/** What this wallet has in that block. */
async function sentIn(ask: AskNetwork, address: string, height: bigint): Promise<readonly Found[] | null> {
  const block = await blockAt(ask, height, true);
  return (
    block &&
    block.transactions.flatMap((each): Found[] => {
      const { hash, from, to, nonce, value, input } = (typeof each === 'object' && each !== null ? each : {}) as Record<string, unknown>;
      const [number, much] = [quantityOf(nonce), quantityOf(value)];
      if (typeof from !== 'string' || from.toLowerCase() !== address.toLowerCase() || typeof hash !== 'string') return [];
      if (number === null || much === null || typeof input !== 'string') return [];
      const call = { to: typeof to === 'string' ? to : '', value: String(much), data: input };
      return [{ hash, nonce: number, call, height, blockHash: block.hash }];
    })
  );
}
/**
 * The one that has this number, which is used up: the block in which the count went past it holds it. However long ago that was, it takes a few more
 * questions, and a network that doesn't keep its older blocks answers none of them. Null: nobody could say.
 */
async function ownerOf(ask: Asks, address: string, nonce: number): Promise<Found | null> {
  const top = await blockAt(ask, 'latest');
  if (!top) return null;
  let [low, high] = [top.height, top.height];
  for (let step = 4n; low === high; step *= 8n) {
    const at = top.height > step ? top.height - step : 0n;
    const count = await countOf(ask, address, heightOf(at));
    if (count === null || (at === 0n && count > BigInt(nonce))) return null;
    if (count > BigInt(nonce)) low = high = at;
    else low = at;
  }
  while (high - low > 1n) {
    const middle = (low + high) / 2n;
    const count = await countOf(ask, address, heightOf(middle));
    if (count === null) return null;
    if (count > BigInt(nonce)) high = middle;
    else low = middle;
  }
  return (await sentIn(ask, address, high))?.find((one) => one.nonce === BigInt(nonce)) ?? null;
}
const wordsOf = ({ chainId, to, value, data }: Called): string => callWords({ chainId, to, value: BigInt(value), data });
/** With more than this after it nobody looks through them all, and then nobody can say. */
const MANY = 256n;
/**
 * The same thing under a later number than the one it was given. A wallet that they brought takes its own number, and another page can have had the first
 * one a moment before. Every number after that one has to be found, each for good, or nobody can say that it isn't among them: that is null.
 */
async function laterOnes(ask: Asks, address: string, first: Found, is: (call: Found['call']) => boolean): Promise<readonly Found[] | null> {
  const top = await blockAt(ask, 'latest');
  if (!top) return null;
  const counted = (height: bigint) => countOf(ask, address, heightOf(height));
  /** The blocks in which the count grows, and no other one is read. */
  async function grows(low: bigint, atLow: bigint, high: bigint, atHigh: bigint): Promise<readonly bigint[] | null> {
    if (atLow === atHigh) return [];
    if (high - low <= 1n) return [high];
    const middle = (low + high) / 2n;
    const count = await counted(middle);
    if (count === null) return null;
    const [below, above] = await Promise.all([grows(low, atLow, middle, count), grows(middle, count, high, atHigh)]);
    return below && above && [...below, ...above];
  }
  const [before, now] = [await counted(first.height), await counted(top.height)];
  if (before === null || now === null || now - first.nonce > MANY) return null;
  const heights = await grows(first.height, before, top.height, now);
  const blocks = heights && (await Promise.all([first.height, ...heights].map((height) => sentIn(ask, address, height))));
  if (!blocks || blocks.includes(null)) return null;
  const after = blocks.flatMap((block) => block!).filter(({ nonce }) => nonce > first.nonce);
  const same = after.filter(({ call }) => is(call));
  if (same.length > 0) return same;
  if (BigInt(after.length) !== now - first.nonce - 1n) return null;
  const last = after.at(-1);
  return !last || (await isUnder(ask, last.height, last.blockHash)) ? [] : null;
}

/** About two minutes on Base. A node that tells what a contract wrote down can be so far behind the one that counts, and then it only shows less. */
const BEHIND = 60n;
/** Whether the last one of this wallet went out longer ago than that, in a block that nothing takes back. */
async function restsSince(ask: Asks, address: string, used: bigint): Promise<boolean> {
  const top = await blockAt(ask, 'latest');
  const [settled, then] = [
    await settledOf(ask, address),
    top && top.height > BEHIND ? await countOf(ask, address, heightOf(top.height - BEHIND)) : null,
  ];
  return settled !== null && settled >= used && then !== null && then >= used;
}

export interface Wallet {
  readonly ask: Asks;
  readonly address: string;
  /** Of a wallet that we made, what our service knows. Null: they brought it, and only the network can be asked. */
  readonly ours: ((call: Called & { nonce: number }) => Promise<SendResult>) | null;
}

/** What became of `call`, which was given that number. */
export async function fateOf(wallet: Wallet, call: Called, asked: Asked): Promise<Fate> {
  if (!asked.final) return soFar(wallet, call, asked);
  let nonce = asked.nonce;
  // Read first: what is final by then stays as it is while the rest is asked.
  const settled = await countOf(wallet.ask, wallet.address, 'finalized');
  const fate = await soFar(wallet, call, asked, (later) => (nonce = later));
  const isFinal = settled !== null && nonce !== null && settled > BigInt(nonce);
  if (fate.is === 'waits' && fate.isDown && fate.hash !== null && isFinal) return { is: 'turned down', hash: fate.hash };
  if ((fate.is !== 'turned down' && fate.is !== 'replaced') || isFinal) return fate;
  return fate.is === 'replaced' ? waits(asked.hash ?? null) : { ...waits(fate.hash), isDown: true };
}
/** `has`: told the number that it has, where that is a later one than it was given. */
async function soFar(
  { ask, address, ours }: Wallet,
  call: Called,
  { nonce, hash = null, there, written, soon }: Asked,
  has: (nonce: number) => void = () => undefined,
): Promise<Fate> {
  if (hash !== null) {
    const at = await landed(ask, hash);
    if (!at) return waits(hash);
    if (at.is !== 'unseen') return told(at, hash);
  }
  if (soon || nonce === null) return waits(hash);
  const isThere = async (): Promise<boolean | null> => (there ? await there() : null);
  const DONE = { is: 'done', hash: null, block: null } as const;
  if (ours) {
    const said = await ours({ ...call, nonce }).catch(() => null);
    if (said?.ok) return fateByHash(ask, said.data.hash);
    if (said?.nothingSent) return { is: 'never' };
    // The same thing can be there by another one of theirs, and then it isn't done a second time.
    if (await isThere()) return DONE;
    if (said?.failure === 'replaced') return { is: 'replaced' };
    return {
      ...waits(hash, said?.look ? (lostWords(said) ?? null) : null),
      again: true,
      ...(said?.waits ? { until: said.waits.until } : {}),
    };
  }
  const used = await countOf(ask, address, 'latest');
  const sent = await countOf(ask, address, 'pending');
  if (used === null || sent === null) return waits(hash);
  // Asked after the count: what went in before that is there by now.
  const does = await isThere();
  if (does) return DONE;
  if (there && does === null) return waits(hash);
  // Behind a number that is missing the network counts nothing, so there it doesn't tell whether it has this one. It goes in as soon as the gap is filled.
  if (used <= BigInt(nonce)) return sent === BigInt(nonce) ? { is: 'unseen' } : waits(hash);
  // Their wallet can have sent it anew by itself, with a higher fee and another hash. So the one that has its number is looked at.
  const it = await ownerOf(ask, address, nonce);
  const is = (one: Found['call']): boolean => wordsOf({ ...one, chainId: call.chainId }) === wordsOf(call);
  if (it && is(it.call)) return fateByHash(ask, it.hash);
  if (it && !(await isUnder(ask, it.height, it.blockHash))) return waits(hash);
  // The wallet's own numbers come first: whoever finds it under a later one knows more than somebody who only doesn't see what it does.
  const later = it && (await laterOnes(ask, address, it, is));
  if (later && later.length > 0) {
    const fates = await Promise.all(later.map(async (one) => ({ one, fate: await fateByHash(ask, one.hash) })));
    const counts = fates.find(({ fate }) => fate.is === 'done') ?? fates.find(({ fate }) => fate.is === 'waits') ?? fates.at(-1)!;
    has(Number(counts.one.nonce));
    return counts.fate;
  }
  // What is still on its way can be this very one, and no network says what that does.
  const rests = sent <= used;
  // Where nobody can look through them all, what its contract wrote down says it, once the last one went out long enough ago.
  if (rests && (later || (written && does === false && (await restsSince(ask, address, used))))) return { is: 'replaced' };
  return it ? waits(hash) : waits(hash, TAKEN);
}

/** Whether nothing more can come of one number: what has it is in a block with no rival, or the network turned it down for good. Null: nobody could say. */
async function isOver(ask: Asks, those: readonly { hash: string; call: string }[]): Promise<boolean | null> {
  if (those.some(({ call }) => call !== those[0]!.call)) return false;
  const all = await Promise.all(those.map(({ hash }) => landed(ask, hash)));
  return all.some((one) => one?.is === 'done') || all.every((one) => one?.is === 'failed') ? true : all.includes(null) ? null : false;
}

/**
 * Whether anything of this wallet can still go in beside what leaves next. `taking`: the number that this takes, because of two with one number only one can go
 * in. Null: it takes none, like an order that is only signed, and then whatever went out before has to be over first. What is in a block counts as long as that
 * block can be taken back and something else may come of it. Null as the answer: nobody could say, and then nothing leaves.
 */
export async function canStillLand(
  { ask, address, handedIn }: { ask: Asks; address: string; handedIn: ((from: number) => Promise<readonly Handed[] | null>) | null },
  taking: number | null,
): Promise<boolean | null> {
  const top = await blockAt(ask, 'latest');
  if (!top) return null;
  const used = await countOf(ask, address, heightOf(top.height));
  if (used === null) return null;
  const settled = used === 0n ? 0n : await (handedIn ? settledOf : nearlySettledOf)(ask, address, top);
  if (settled === null) return null;
  const counts = (nonce: bigint): boolean => taking === null || nonce !== BigInt(taking);
  const rows = handedIn && (await handedIn(Number(settled < used ? settled : used)).catch(() => null));
  // Counted last: whatever our service handed in before that is known to it.
  const sent = await countOf(ask, address, 'pending');
  if (sent === null || (handedIn && !rows)) return null;
  // Somebody counted one before it that the network doesn't show any more, as when its block was taken back a moment ago. That one can come again.
  if (taking !== null && BigInt(taking) > sent) return true;
  for (let nonce = used; nonce < sent; nonce += 1n) if (counts(nonce)) return true;
  if ((rows ?? []).some((one) => BigInt(one.nonce) >= used && counts(BigInt(one.nonce)))) return true;
  const shallow = settled >= used ? [] : (rows ?? (await inTheLast(ask, address, top)));
  if (!shallow) return null;
  const answers: (boolean | null)[] = [];
  for (let nonce = settled; nonce < used; nonce += 1n) {
    const those = shallow.filter((one) => BigInt(one.nonce) === nonce);
    // Of a wallet we made, one without a row went around us, and nothing is known of it but that it is in. Of one they brought it has to be found.
    if (counts(nonce) && (those.length > 0 || !rows)) answers.push(those.length > 0 ? await isOver(ask, those) : null);
  }
  if (answers.includes(false)) return true;
  // All of it was read below one block. Where that doesn't stand any more, something that was in may be out again, and none of this holds.
  const stands = (await blockAt(ask, top.height))?.hash === top.hash;
  return answers.includes(null) || !stands ? null : false;
}
/** Of a wallet that they brought, what is in the blocks that can still be taken back. */
async function inTheLast(ask: Asks, address: string, top: Block): Promise<readonly { nonce: number; hash: string; call: string }[] | null> {
  const heights = Array.from({ length: Number(DEEP) }, (_, n) => top.height - BigInt(n)).filter((height) => height > 0n);
  const all = await Promise.all(heights.map((height) => sentIn(ask, address, height)));
  if (all.includes(null)) return null;
  return all.flatMap((block) =>
    block!.map(({ nonce, hash, call }) => ({ nonce: Number(nonce), hash, call: wordsOf({ ...call, chainId: 0 }) })),
  );
}

/** The number that the next transaction of a wallet takes that they brought, or something `urgent`: the first one that no block has. Null: nobody could say. */
export async function nextOf(ask: Asks, address: string, urgent?: true): Promise<number | null> {
  const next = await countOf(ask, address, urgent ? 'latest' : 'pending');
  return next === null || next > BigInt(Number.MAX_SAFE_INTEGER) ? null : Number(next);
}
/**
 * What something urgent offers for a number that another transaction of a brought wallet has: four times what the network takes, as far as the wallet can pay it.
 * Null: nothing has that number, or nobody could say, and then the wallet names the fee.
 */
export async function offerAhead(
  ask: Asks,
  address: string,
  nonce: number,
  { to, value, data }: Called,
): Promise<{ maxFeePerGas: string; maxPriorityFeePerGas: string } | null> {
  const [next, ...read] = await Promise.all([
    countOf(ask, address, 'pending'),
    ask('eth_gasPrice', []),
    ask('eth_maxPriorityFeePerGas', []),
    ask('eth_getBalance', [address, 'latest']),
    ask('eth_estimateGas', [{ from: address, to, value, data }, 'latest']),
  ]);
  const [price, tip, has, needs] = read.map(quantityOf);
  if (next === null || next <= BigInt(nonce) || !price || !needs || has === null || has === undefined) return null;
  const can = (has - BigInt(value)) / withRoom(needs);
  const most = 4n * price < can ? 4n * price : can;
  if (most <= price) return null;
  const wants = 4n * (tip ?? 0n) || most / 4n;
  return { maxFeePerGas: heightOf(most), maxPriorityFeePerGas: heightOf(wants < most ? wants : most) };
}
