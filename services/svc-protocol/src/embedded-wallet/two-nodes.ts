/**
 * A network where money is real is read from several nodes that don't depend on each other, and only what all of them say counts. Where they may differ by a
 * few blocks, the careful one of the answers does: the lower block, the smaller balance, the higher fee. Undefined: they contradict each other, so nobody
 * knows.
 */
import { isRecord } from '@intafaced/contracts/guards';
import { quantityOf } from '@intafaced/contracts/in-a-block';
import type { NodeJson } from '@intafaced/contracts/protocol-embedded-wallet';

type Said = readonly NodeJson[];
const isSame = (said: Said): boolean => said.every((one) => JSON.stringify(one) === JSON.stringify(said[0]));
const all = (said: Said): NodeJson | undefined => (isSame(said) ? said[0] : undefined);
/** Only if every one of them is a number. */
function pick(said: Said, better: (one: bigint, than: bigint) => boolean): NodeJson | undefined {
  let best: { value: bigint; as: NodeJson } | null = null;
  for (const as of said) {
    const value = quantityOf(as);
    if (value === null) return undefined;
    if (best === null || better(value, best.value)) best = { value, as };
  }
  return best?.as;
}
const least = (said: Said) => pick(said, (one, than) => one < than);
const most = (said: Said) => pick(said, (one, than) => one > than);
/** The same in these fields. What else a node writes beside them is its own affair. */
function agreeIn(said: Said, names: readonly string[]): boolean {
  const [first] = said;
  return (
    isRecord(first) &&
    said.every((one) => isRecord(one) && names.every((name) => JSON.stringify(one[name]) === JSON.stringify(first[name])))
  );
}
const isNamed = (at: unknown): boolean => typeof at === 'string' && !at.startsWith('0x');

function block(said: Said, at: unknown): NodeJson | undefined {
  // One of them doesn't have it yet, so nothing stands on it.
  if (said.includes(null)) return null;
  if (agreeIn(said, ['number', 'hash', 'parentHash']) && agreeIn(said, ['transactions'])) return said[0];
  if (!isNamed(at)) return undefined;
  const heights = said.flatMap((one) => (isRecord(one) ? (quantityOf(one.number) ?? []) : []));
  const lowest = heights.reduce<bigint | undefined>((low, one) => (low === undefined || one < low ? one : low), undefined);
  if (lowest === undefined || heights.length !== said.length || heights.every((one) => one === lowest)) return undefined;
  return said[heights.indexOf(lowest)];
}

export function agreed(method: string, params: readonly unknown[], said: Said): NodeJson | undefined {
  switch (method) {
    case 'eth_blockNumber':
    case 'eth_getBalance':
      return least(said);
    case 'eth_getTransactionCount':
      // What waits is behind what is in a block: the next free number is the one that none of them has.
      return params[1] === 'pending' ? most(said) : params[1] === 'latest' ? least(said) : all(said);
    case 'eth_gasPrice':
    case 'eth_maxPriorityFeePerGas':
    case 'eth_estimateGas':
      return most(said);
    case 'eth_getBlockByNumber':
      return block(said, params[0]);
    case 'eth_getTransactionByHash':
      // Known to one of them is known: nobody may say that it isn't there.
      return said.find((one) => one !== null) ?? null;
    case 'eth_getTransactionReceipt':
      return said.includes(null) ? null : agreeIn(said, ['transactionHash', 'status', 'blockNumber', 'blockHash']) ? said[0] : undefined;
    default:
      return all(said);
  }
}
