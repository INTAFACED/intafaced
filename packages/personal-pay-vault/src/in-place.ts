import {
  createTestClient,
  custom,
  encodeAbiParameters,
  keccak256,
  numberToHex,
  toHex,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem';
import { MORE_CARDS_ABI, WALLET_CARD_ABI, WALLET_CARD_BYTECODE } from './artifact.js';
import { FIRST_WALLET_CARD_BYTECODE } from './first.js';
import { firstMoreCardsCreation, moreCardsAddress, moreCardsCreation } from './more-cards.js';
import { walletCardAddress, walletCardCreation } from './wallet-card.js';

/**
 * THE CARDS OF A PRACTICE NETWORK GET THE NEWEST CONTRACT WHERE THEY ARE. So each keeps its owner, its holder, its limit, what its owner allowed in the dollars
 * and the word that ends it. Only a practice network can do that, and only there these two contracts can be made at all. What a newer one adds stands
 * last in every struct and behind every mapping of the one before.
 */
type Which = 'card' | 'moreCards';
const PARTS = {
  card: {
    at: walletCardAddress,
    abi: WALLET_CARD_ABI,
    newest: (pay: Address) => walletCardCreation(pay, WALLET_CARD_BYTECODE),
    first: (pay: Address) => walletCardCreation(pay, FIRST_WALLET_CARD_BYTECODE),
  },
  moreCards: { at: moreCardsAddress, abi: MORE_CARDS_ABI, newest: moreCardsCreation, first: firstMoreCardsCreation },
} as const;

/** What a contract is once it is made. It is only asked, and nothing is made. Null: the one it stands on isn't there yet. */
const made = async (client: PublicClient, creation: Hex): Promise<Hex | null> =>
  (await client.call({ data: creation }).catch(() => null))?.data ?? null;
const codeAt = async (client: PublicClient, address: Address): Promise<Hex | null> => (await client.getCode({ address })) ?? null;

/** Whether the newest one is there. */
export async function isNewest(client: PublicClient, pay: Address, which: Which): Promise<boolean> {
  const part = PARTS[which];
  const [code, wanted] = await Promise.all([codeAt(client, part.at(pay)), made(client, part.newest(pay))]);
  return code !== null && code === wanted;
}

/**
 * Puts the newest one there, in the place of nothing or of an earlier one: nobody but us could ever put another one at that address.
 * Whoever calls this makes sure that nothing is paid with a card meanwhile.
 */
export async function putNewest(client: PublicClient, pay: Address, which: Which): Promise<void> {
  const part = PARTS[which];
  const address = part.at(pay);
  const [code, next, first] = await Promise.all([codeAt(client, address), made(client, part.newest(pay)), made(client, part.first(pay))]);
  if (next === null) throw new Error('the cards can’t be made before the contract that pays');
  if (code === next) return;
  const anvil = createTestClient({ mode: 'anvil', transport: custom(client) });
  // First what it will read, which the one that is there doesn't know: if this stops in the middle, the next try does all of it again.
  if (code !== null && code === first)
    for (const [slot, value] of await paidBefore(client, address, part.abi))
      await anvil.setStorageAt({ address, index: slot, value: numberToHex(value, { size: 32 }) });
  await anvil.setCode({ address, bytecode: next });
}

const DAY = 86_400n;
const PAGE = 5_000n;
/** Of both contracts, behind what the first ones had. */
const PAID = 2n;
const slotOf = (key: Hex, mapping: bigint): bigint =>
  BigInt(keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'uint256' }], [key, mapping])));
/**
 * What each card paid in the last 24 hours, as `AnyDay` keeps it. The first contracts kept one sum for the day of the calendar, and their events say the rest.
 * What an owner said yes to is in here too, so for a day a shared card may ask its owner sooner, and never later.
 */
async function paidBefore(client: PublicClient, address: Address, abi: typeof WALLET_CARD_ABI | typeof MORE_CARDS_ABI) {
  const newest = await client.getBlock();
  const paid = new Map<Hex, { at: bigint; amount: bigint }[]>();
  for (let toBlock = newest.number; ; toBlock -= PAGE) {
    const fromBlock = toBlock >= PAGE ? toBlock - PAGE + 1n : 0n;
    const logs = await client.getContractEvents({ address, abi, eventName: 'Accepted', fromBlock, toBlock, strict: true });
    for (const { args, blockNumber } of logs.reverse()) {
      const { timestamp: at } = await client.getBlock({ blockNumber });
      if (at + DAY > newest.timestamp) paid.set(args.cardId, [{ at, amount: args.amount }, ...(paid.get(args.cardId) ?? [])]);
    }
    if (fromBlock === 0n || (await client.getBlock({ blockNumber: fromBlock })).timestamp + DAY <= newest.timestamp) break;
  }
  return [...paid].flatMap(([card, all]): (readonly [Hex, bigint])[] => {
    const base = slotOf(card, PAID);
    const payments = numberToHex(base + 1n, { size: 32 });
    const sum = all.reduce((of, { amount }) => of + amount, 0n);
    return [
      ...all.map(({ at, amount }, i) => [slotIn(payments, BigInt(i)), at | (amount << 64n)] as const),
      [numberToHex(base, { size: 32 }), sum | (BigInt(all.length) << 192n)] as const,
    ];
  });
}
const slotIn = (mapping: Hex, i: bigint): Hex => keccak256(encodeAbiParameters([{ type: 'uint256' }, { type: 'bytes32' }], [i, mapping]));
