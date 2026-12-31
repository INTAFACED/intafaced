import { hexOf } from '@intafaced/feature-kit';
import type { Terms } from '@intafaced/money-contract';
import { lower, Reverted, USDC_ABI, type Block, type Call, type Contract, type Usdc, type World } from '@intafaced/pretend-chain';
import { SAVINGS_ABI, savingsPlace } from '@intafaced/savings-pool';
import { decodeFunctionData, encodeEventTopics, encodeFunctionData, encodeFunctionResult, maxUint256, type Address, type Hex } from 'viem';

const SOMEBODY: Address = '0x00000000000000000000000000000000005a7e00';

/**
 * Our savings contract as far as a promise sees it: it takes a number once, before its second, and the transfer out of the wallet comes right after it.
 * Whose signature it needs and what becomes of the money inside is tested on the real one (packages/savings-pool).
 */
export class PretendSavings implements Contract<Set<string>> {
  readonly code: Hex = '0x60806040';
  readonly address: Address;
  since?: number;
  constructor(
    private readonly world: World,
    private readonly usdc: Usdc,
  ) {
    this.address = lower(savingsPlace(usdc.address).address);
    world.add(this);
  }
  start = (): Set<string> => new Set();
  copy = (used: Set<string>): Set<string> => new Set(used);

  /** What a person signs once when they switch it on. */
  allow = (wallet: Address): void =>
    this.world.always(this.usdc, (s) => void s.allowances.set(`${lower(wallet)}:${this.address}`, maxUint256));
  used = (wallet: Address, run: Hex, block?: Block): boolean => this.world.stateOf(this, block).has(`${lower(wallet)}:${lower(run)}`);
  put = (wallet: string, terms: Pick<Terms, 'nonce' | 'diesAt'>, units: bigint): void => {
    const plan = { person: hexOf(wallet), runner: SOMEBODY, pool: SOMEBODY, keep: 0n, most: 0n, number: 0n, endsAt: 0n };
    const args = [plan, '0x', hexOf(terms.nonce), units, BigInt(Date.parse(terms.diesAt) / 1000)] as const;
    this.world.send({ from: SOMEBODY, to: this.address, data: encodeFunctionData({ abi: SAVINGS_ABI, functionName: 'putIn', args }) });
  };

  async run(call: Call, used: Set<string>): Promise<Hex> {
    const asked = decodeFunctionData({ abi: SAVINGS_ABI, data: call.data });
    if (asked.functionName === 'authorizationState')
      return encodeFunctionResult({
        abi: SAVINGS_ABI,
        functionName: 'authorizationState',
        result: used.has(`${lower(asked.args[0])}:${lower(asked.args[1])}`),
      });
    if (asked.functionName !== 'putIn') throw new Reverted(null);
    const [{ person }, , run, amount, before] = asked.args;
    if (call.time >= before) throw new Reverted('TooLate');
    const number = `${lower(person)}:${lower(run)}`;
    if (used.has(number)) throw new Reverted('RunDone');
    used.add(number);
    const topics = encodeEventTopics({ abi: SAVINGS_ABI, eventName: 'AuthorizationUsed', args: { authorizer: person, nonce: run } });
    call.log(
      topics.flatMap((topic) => topic ?? []),
      '0x',
    );
    await call.call(
      this.usdc.address,
      encodeFunctionData({ abi: USDC_ABI, functionName: 'transferFrom', args: [person, this.address, amount] }),
    );
    return encodeFunctionResult({ abi: SAVINGS_ABI, functionName: 'putIn', result: amount });
  }
}
