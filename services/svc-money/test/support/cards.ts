import { lowerHex } from '@intafaced/feature-kit';
import { MORE_CARDS_ABI, moreCardsAddress, payOnceAddress, walletCardId } from '@intafaced/personal-pay-vault';
import { lower, Reverted, USDC_ABI, type Call, type Contract, type Usdc, type World } from '@intafaced/pretend-chain';
import {
  decodeFunctionData,
  encodeEventTopics,
  encodeFunctionData,
  encodeFunctionResult,
  parseAbi,
  toHex,
  type Address,
  type Hex,
} from 'viem';

const ANYBODY: Address = '0x00000000000000000000000000000000000a11ce';
const PAYS = parseAbi(['function pays(address owner, bytes32 slot, address to, uint256 amount, bytes32 nonce, uint256 before, bool yes)']);
const ERC1271 = parseAbi(['function isValidSignature(bytes32 hash, bytes signature) view returns (bytes4)']);
const DAY = 86_400n;

interface Card {
  readonly over?: boolean;
  readonly limit: bigint;
  readonly took: readonly { readonly units: bigint; readonly at: bigint }[];
}
/**
 * The contract of the cards that people share, as far as a promise sees it: up to its limit in any 24 hours a card takes dollars out of its owner's wallet
 * and pays them under a number of the contract's own. Who has to sign what is tested on the real one (services/svc-personal-pay/test/shared-cards.test.ts).
 */
export class PretendCards implements Contract<Map<Hex, Card>> {
  readonly code: Hex = '0x60806040';
  readonly address: Address;
  /** Who gets what a card pays. */
  readonly shops: Address;
  since?: number;
  constructor(
    private readonly world: World,
    private readonly usdc: Usdc,
  ) {
    this.shops = lowerHex(payOnceAddress(usdc.address));
    this.address = lowerHex(moreCardsAddress(this.shops));
    world.add(this);
  }
  start = (): Map<Hex, Card> => new Map();
  copy = (cards: Map<Hex, Card>): Map<Hex, Card> => new Map(cards);

  /** Its owner has signed it, or another limit for it, and somebody brought that to the network. */
  make(owner: string, slot: string, limit: bigint): void {
    this.world.always(
      this,
      (cards) =>
        void cards.set(walletCardId(lowerHex(owner), lowerHex(slot)), {
          limit,
          took: cards.get(walletCardId(lowerHex(owner), lowerHex(slot)))?.took ?? [],
        }),
    );
    this.world.always(this.usdc, (s) => void s.allowances.set(`${lowerHex(owner)}:${this.address}`, 2n ** 256n - 1n));
  }
  /** Its owner ended it, and the network shows that. */
  end(owner: string, slot: string): void {
    const id = walletCardId(lowerHex(owner), lowerHex(slot));
    this.world.always(this, (cards) => void cards.set(id, { limit: 0n, took: [], ...cards.get(id), over: true }));
  }
  /** As if everything that these cards took had been so many seconds ago. */
  age(owner: string, slots: readonly string[], seconds: bigint): void {
    const ids = new Set(slots.map((slot) => walletCardId(lowerHex(owner), lowerHex(slot))));
    this.world.always(this, (cards) => {
      for (const [id, card] of cards)
        if (ids.has(id)) cards.set(id, { ...card, took: card.took.map((one) => ({ ...one, at: one.at - seconds })) });
    });
  }
  /** Whoever holds it hands a payment to the network, with us or past us. `yes`: with its owner's yes to this very one, which its limit doesn't count. */
  pays(owner: string, slot: string, { nonce, diesAt }: { nonce: string; diesAt: string }, units: bigint, yes = false): void {
    const args = [
      lowerHex(owner),
      lowerHex(slot),
      this.shops,
      units,
      lowerHex(nonce),
      BigInt(Math.floor(Date.parse(diesAt) / 1000)),
      yes,
    ] as const;
    this.world.send({ from: ANYBODY, to: this.address, data: encodeFunctionData({ abi: PAYS, functionName: 'pays', args }) });
  }

  async run(call: Call, cards: Map<Hex, Card>): Promise<Hex> {
    // The dollars ask whether it really pays.
    if (call.from === this.usdc.address)
      return encodeFunctionResult({ abi: ERC1271, functionName: 'isValidSignature', result: '0x1626ba7e' });
    if (
      call.data.startsWith(encodeFunctionData({ abi: MORE_CARDS_ABI, functionName: 'read', args: [toHex(0, { size: 32 })] }).slice(0, 10))
    ) {
      const [id] = decodeFunctionData({ abi: MORE_CARDS_ABI, data: call.data }).args as [Hex];
      const card = cards.get(lower(id));
      const nobody: Address = `0x${'0'.repeat(40)}`;
      const none = { owner: nobody, over: false, holder: nobody, frees: 0n, spent: 0n, withoutPin: 0, sinceConfirmation: 0n };
      const result = { ...none, over: card?.over ?? false, version: card ? 1n : 0n, limit: card?.limit ?? 0n };
      return encodeFunctionResult({ abi: MORE_CARDS_ABI, functionName: 'read', result });
    }
    const [owner, slot, to, amount, nonce, before, yes] = decodeFunctionData({ abi: PAYS, data: call.data }).args;
    const id = walletCardId(lower(owner), slot);
    const card = cards.get(id);
    const took = card?.took.filter(({ at }) => at + DAY > call.time) ?? [];
    if (!card || card.over || (!yes && took.reduce((all, { units }) => all + units, amount) > card.limit)) throw new Reverted('OverLimit');
    // Before anything else is asked: the dollars ask this contract in turn, and what it remembers then is what stays. A no undoes all of it.
    if (!yes) cards.set(id, { ...card, took: [...took, { units: amount, at: call.time }] });
    const dollars = (data: Hex) => call.call(this.usdc.address, data);
    await dollars(encodeFunctionData({ abi: USDC_ABI, functionName: 'transferFrom', args: [owner, this.address, amount] }));
    const move = [this.address, to, amount, 0n, before, nonce, '0x'] as const;
    await dollars(encodeFunctionData({ abi: USDC_ABI, functionName: 'transferWithAuthorization', args: move }));
    const topics = encodeEventTopics({ abi: MORE_CARDS_ABI, eventName: 'Accepted', args: { paymentId: nonce, cardId: id, to } });
    call.log(
      topics.flatMap((topic) => topic ?? []),
      toHex(amount, { size: 32 }),
    );
    return '0x';
  }
}
