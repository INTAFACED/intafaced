/** How fast a network goes on, so that a payment that waits for its blocks can say when it is there. */
import { answered, owner, read } from '../../services';
import { has, perKey, type Get } from '../../store';
import { looksFor } from './pay';

const BLOCKS = 20;
/** How long a block takes on a network now, in seconds, from its last ones. Null: they don't say. */
const paceOn = perKey((key) => {
  const [address = '', chain = ''] = key.split(' ');
  return read<{ value: number | null; asOf: string }>(
    `next-pace:${key}`,
    async () => {
      const node = looksFor(address, Number(chain));
      const at = async (block: string) => {
        const now = (await node?.('eth_getBlockByNumber', [block, false]).catch(() => null)) as {
          number?: string;
          timestamp?: string;
        } | null;
        return now?.number && now.timestamp ? { number: Number(now.number), at: Number(now.timestamp) } : null;
      };
      const last = await at('latest');
      const before = last && last.number > BLOCKS ? await at(`0x${(last.number - BLOCKS).toString(16)}`) : null;
      const value = last && before && last.at > before.at ? (last.at - before.at) / BLOCKS : null;
      return { ok: true, data: { value, asOf: new Date().toISOString() } };
    },
    60_000,
  );
});
/** How many seconds it takes until Spending lets a payment be spent, and until what it pays out lies in the wallet. Null: nobody knows it now. */
export interface Soon {
  readonly takes: number | null;
  readonly mined: number | null;
}
/** Spending waits for so many blocks, and a wallet for the next one. */
export function soonOf(into: { readonly chainId: number; readonly blocks: number }, get: Get = (one) => one.read()): Soon {
  const { address } = get(owner);
  const pace = address === null ? null : answered(get(paceOn(`${address} ${into.chainId}`)));
  const one = pace !== null && has(pace) ? pace.value : null;
  return { takes: one && Math.ceil(one * into.blocks), mined: one && Math.ceil(one) };
}
