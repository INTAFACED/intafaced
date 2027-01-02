import { encodeAbiParameters, encodeEventTopics, pad, type AbiEvent, type Address, type Hex } from 'viem';
import { expect, it } from 'vitest';
import { loadArtifact } from '../chain/artifacts.js';
import { keeperClient, protectedAccountLook } from './look.js';

const { abi } = loadArtifact('AccountKeeper');
const at = (n: number): Address => `0x${n.toString(16).padStart(40, '0')}`;
const [KEEPER, SAFE, COIN, SHOP, ANNA, BEN] = [at(1), at(2), at(3), at(4), at(5), at(6)];
const txOf = (n: number): Hex => pad(`0x${n.toString(16)}`, { size: 32 });

interface Log {
  readonly block: bigint;
  readonly name: 'Made' | 'Paid';
  readonly args: Readonly<Record<string, unknown>>;
  readonly tx: Hex;
}
const eventOf = (name: string) => (abi as readonly AbiEvent[]).find((one) => one.type === 'event' && one.name === name)!;
/** `shows`: up to here its events are there to read. A node that is behind says no more than that it has none. */
function network(all: readonly Log[], head: bigint, shows = head) {
  const raw = all.map(({ block, name, args, tx }) => {
    const plain = eventOf(name).inputs.filter((one) => !one.indexed);
    return {
      blockNumber: block,
      transactionHash: tx,
      topics: encodeEventTopics({ abi, eventName: name, args }),
      data: encodeAbiParameters(
        plain,
        plain.map((one) => args[one.name!]),
      ),
    };
  });
  return Object.assign(keeperClient('http://127.0.0.1:1'), {
    getBlock: async () => ({ number: head, timestamp: 1n }),
    request: async ({ params: [{ fromBlock, toBlock }] }: { params: [{ fromBlock: Hex; toBlock: Hex }] }) =>
      raw.filter(({ blockNumber }) => blockNumber >= BigInt(fromBlock) && blockNumber <= BigInt(toBlock) && blockNumber <= shows),
  });
}
const pays = (block: bigint, tx: number, more: Readonly<Record<string, unknown>> = {}): Log => ({
  block,
  tx: txOf(tx),
  name: 'Paid',
  args: { safe: SAFE, token: COIN, to: SHOP, amount: 30n, by: ANNA, ...more },
});
const MADE: Log = { block: 10n, tx: txOf(1), name: 'Made', args: { safe: SAFE, owner: ANNA } };
const ASKED = { chainId: 84_532, keeper: KEEPER, account: SAFE, of: { by: ANNA, token: COIN, to: SHOP, amount: '30' } };

it('tells every payment of one kind, however long ago, and whether anything of the account is missing', async () => {
  const logs = [
    MADE,
    pays(20n, 2),
    ...Array.from({ length: 70 }, (_, n) => pays(30n + BigInt(n), 100 + n, { amount: 7n })),
    pays(40n, 3, { by: BEN }),
    pays(41n, 4, { to: BEN }),
    pays(42n, 5, { token: BEN }),
    pays(9_000n, 6),
  ];
  const asks = (since: bigint | null, head = 9_005n) =>
    protectedAccountLook({ open: () => network(logs, head), since: async () => since }).paidBy(ASKED);
  expect(await asks(10n)).toEqual({ block: 9_005, whole: true, txs: [txOf(6), txOf(2)] });
  // Nobody says where it began, so what isn't there can still have happened.
  expect(await asks(null)).toEqual({ block: 9_005, whole: false, txs: [txOf(6)] });
  // So many blocks that one answer doesn't get through them.
  expect(await asks(10n, 200_000n)).toMatchObject({ whole: false });
});

// Catches: a payment that stays missing until the service starts anew, because somebody looked while the node with the events was behind.
it('finds a payment that the node with the events didn’t have a moment ago', async () => {
  let [head, shows] = [9_025n, 9_000n];
  const open = () => network([MADE, pays(9_010n, 2)], head, shows);
  const { paidBy } = protectedAccountLook({ open, since: async () => 10n });
  expect(await paidBy(ASKED)).toMatchObject({ txs: [] });
  [head, shows] = [9_030n, 9_030n];
  expect(await paidBy(ASKED)).toEqual({ block: 9_030, whole: true, txs: [txOf(2)] });
  // Nor does one stay that the network took back and put elsewhere.
  head = shows = 20_000n;
  expect(await paidBy(ASKED)).toEqual({ block: 20_000, whole: true, txs: [txOf(2)] });
});
