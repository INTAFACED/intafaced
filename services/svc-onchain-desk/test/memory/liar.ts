import type { Step, WalletView } from '@intafaced/onchain-desk-contract';
import { wrongIn, type Act } from '@intafaced/onchain-desk-contract/signed';
import { decodeFunctionData, maxUint256, toHex, type Address, type Hex } from 'viem';
import { ACCOUNTS_ABI } from '../../src/cow/abi.js';
import { throughAccount, type Call } from '../../src/cow/plan.js';
import type { MemoryChain } from './memory-chain.js';

/**
 * A service that says other things than ours does. It takes the transactions that our own just drafted for an act and leaves some out, repeats or swaps
 * them, mixes in what an older draft held, and changes amounts, addresses and conditions. Whatever the screen would still let through is then really sent,
 * on a copy of the chain, and has to come out as the honest ones do.
 */
interface Dice {
  readonly next: () => number;
  readonly whole: (low: number, high: number) => number;
  readonly one: <T>(list: readonly T[]) => T | undefined;
}
interface Drafted {
  readonly steps: readonly Step[];
  readonly act: Act;
  readonly wallet: Address;
  readonly view: WalletView;
}

/** The same list with one thing gone, twice, in another place, or with one more from elsewhere. */
function shuffled<T>(list: readonly T[], from: readonly T[], r: Dice): T[] {
  const all = [...list];
  const at = r.whole(0, Math.max(0, all.length - 1));
  const [it] = all.slice(at);
  const how = r.whole(0, 3);
  if (how === 0) all.splice(at, 1);
  else if (how === 1 && it !== undefined) all.splice(r.whole(0, all.length), 0, it);
  else if (how === 2 && it !== undefined) {
    all.splice(at, 1);
    all.splice(r.whole(0, all.length), 0, it);
  } else {
    const other = r.one(from);
    if (other !== undefined) all.splice(r.whole(0, all.length), r.whole(0, 1), other);
  }
  return all;
}
const WORD = 64;
/** One word of a call: a little more or less, twice, half, nothing, all there is, or what stands somewhere else in it. */
function otherWord(data: Hex, r: Dice): Hex {
  const words = Math.floor((data.length - 10) / WORD);
  if (words < 1) return data;
  const start = (i: number) => 10 + i * WORD;
  // The last one is most often the amount.
  const at = r.next() < 0.5 ? words - 1 : r.whole(0, words - 1);
  const is = BigInt(`0x${data.slice(start(at), start(at + 1))}`);
  const some = r.whole(0, words - 1);
  const becomes =
    r.one([is + 1n, is - 1n, is * 2n, is / 2n, 0n, maxUint256, BigInt(`0x${data.slice(start(some), start(some + 1))}`)]) ?? is;
  const word = toHex(((becomes % 2n ** 256n) + 2n ** 256n) % 2n ** 256n, { size: 32 }).slice(2);
  return `0x${data.slice(2, start(at))}${word}${data.slice(start(at + 1))}`;
}
function callsOf(step: Step): Call[] | null {
  try {
    const { functionName, args } = decodeFunctionData({ abi: ACCOUNTS_ABI, data: toHexText(step.data) });
    return functionName === 'executeOwnHooks' ? args[0].map(({ target, callData }) => ({ target, callData })) : null;
  } catch {
    return null;
  }
}
const toHexText = (text: string): Hex => `0x${text.replace(/^0x/, '')}`;

function otherStep(step: Step, older: readonly Step[], r: Dice): Step {
  const calls = callsOf(step);
  if (calls !== null && r.next() < 0.8) {
    const theirs = older.flatMap((s) => callsOf(s) ?? []);
    const at = r.whole(0, calls.length - 1);
    const changed =
      r.next() < 0.5 ? shuffled(calls, theirs, r) : calls.map((c, i) => (i === at ? { ...c, callData: otherWord(c.callData, r) } : c));
    return { ...step, data: throughAccount(changed) };
  }
  const how = r.next();
  const other = r.one(older);
  if (how < 0.55) return { ...step, data: otherWord(toHexText(step.data), r) };
  if (how < 0.7 && other) return { ...step, to: other.to };
  if (how < 0.8) return { ...step, onlyIf: null };
  if (how < 0.9 && step.onlyIf)
    return {
      ...step,
      onlyIf: { ...step.onlyIf, result: otherWord(`0x00000000${step.onlyIf.result.slice(2)}`, r).replace(/^0x.{8}/, '0x') },
    };
  return { ...step, onlyIf: other?.onlyIf ?? null };
}

/** Down to the calls, for whoever looks for the cause. */
const told = (steps: readonly Step[]): string =>
  steps
    .map((s) => {
      const calls = callsOf(s);
      return `  ${s.to} if ${s.onlyIf?.result ?? 'anything'}:${calls === null ? ` ${s.data}` : calls.map((c) => `\n    ${c.target} ${c.callData}`).join('')}`;
    })
    .join('\n');

/**
 * What the page would send, and what is on the chain after it. `stopped`: a step didn't fit any more, or the chain refused it whole. The page stops there
 * and says so. Nothing of it stays.
 */
const after = (chain: MemoryChain, wallet: Address, steps: readonly Step[], holds: (step: Step) => Promise<boolean>) =>
  chain.trial(async () => {
    for (const step of steps)
      if (!(await holds(step)) || !chain.send(wallet, step.to, step.data).ok) return { is: chain.remembers(), stopped: true };
    return { is: chain.remembers(), stopped: false };
  });

/** How often one draft is changed, and how many of those the screen let through. */
export interface Heard {
  told: number;
  passed: number;
}
export async function lies(
  { steps, act, wallet, view }: Drafted,
  {
    chain,
    holds,
    older,
    r,
    heard,
    times,
  }: {
    chain: MemoryChain;
    holds: (step: Step) => Promise<boolean>;
    older: readonly Step[];
    r: Dice;
    heard: Heard;
    times: number;
  },
): Promise<void> {
  for (let i = 0; i < times; i++) {
    let made: Step[] = [...steps];
    for (let n = r.whole(1, 2); n > 0; n--) {
      const at = r.whole(0, Math.max(0, made.length - 1));
      made = r.next() < 0.35 ? shuffled(made, older, r) : made.map((s, j) => (j === at ? otherStep(s, older, r) : s));
    }
    if (JSON.stringify(made) === JSON.stringify(steps)) continue;
    heard.told++;
    if (wrongIn(made, act, { wallet, view }) !== null) continue;
    heard.passed++;
    const [before, honest, theirs] = [chain.remembers(), await after(chain, wallet, steps, holds), await after(chain, wallet, made, holds)];
    for (const name of new Set([...before.keys(), ...honest.is.keys(), ...theirs.is.keys()])) {
      const of = (on: ReadonlyMap<string, string>) => on.get(name) ?? '0';
      const [was, is, says] = [of(before), of(honest.is), of(theirs.is)];
      if (is === says || (theirs.stopped && says === was)) continue;
      // What may be taken for an order that ended is lowered along with it. It may stay as it was, or go down only a part of the way.
      const lowered = name.startsWith('may take') && act.does === 'end' && BigInt(is) <= BigInt(says) && BigInt(says) <= BigInt(was);
      if (!lowered)
        throw new Error(
          `the screen let another "${act.does}" through: ${name} is ${says} and not ${is}, it was ${was}\n${told(made)}\ninstead of\n${told(steps)}`,
        );
    }
  }
}
