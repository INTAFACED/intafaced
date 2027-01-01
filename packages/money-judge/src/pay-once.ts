import { hexOf } from '@intafaced/feature-kit';
import {
  LONGEST_SPEND,
  NO_GUARD,
  notPaidTypedData,
  oursIn,
  paidTypedData,
  PAY_ONCE_ABI,
  payOnceAddress,
  REFUND_TIME,
  refundId,
  spendId,
  type TypedData,
} from '@intafaced/personal-pay-vault';
import { lower, Reverted, USDC_ABI, type Call, type Contract } from '@intafaced/pretend-chain';
import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionData,
  encodeFunctionResult,
  recoverTypedDataAddress,
  type Address,
  type Hex,
} from 'viem';

const NOBODY: Address = '0x0000000000000000000000000000000000000000';
const uint = { type: 'uint256' } as const;
export interface HeldPayment {
  readonly payer: Address;
  readonly until: bigint;
  /** 1 held, 2 paid, 3 back with the payer. */
  readonly state: 1 | 2 | 3;
  readonly partner: Address;
  readonly refundsUntil: bigint;
  readonly amount: bigint;
  readonly ours: bigint;
  readonly refunded: bigint;
}
type Payments = Map<Hex, HeldPayment>;

/**
 * `packages/personal-pay-vault/contracts/PayOnce.sol` a second time, for the network in memory. The real one has its own tests. Two things it has no part
 * for: a guard that has to agree, and our part going home after half a year.
 */
export class PayOnce implements Contract<Payments> {
  readonly code: Hex = '0x6080604053';
  readonly address: Address;
  constructor(
    private readonly chainId: number,
    private readonly token: Address,
    house: Address,
  ) {
    this.address = lower(payOnceAddress(token, house));
  }
  start = (): Payments => new Map();
  copy = (all: Payments): Payments => new Map(all);

  private get at() {
    return { chainId: this.chainId, pay: this.address };
  }
  private async isBy(who: Address, data: TypedData, signature: Hex): Promise<boolean> {
    const { EIP712Domain: _, ...types } = data.types;
    const signed = { domain: data.domain, types, primaryType: data.primaryType, message: data.message, signature };
    return recoverTypedDataAddress(signed).then(
      (by) => lower(by) === who,
      () => false,
    );
  }
  private async says(call: Call, data: Hex): Promise<void> {
    await call.call(this.token, data);
  }
  private sends = (call: Call, to: Address, units: bigint): Promise<void> =>
    this.says(call, encodeFunctionData({ abi: USDC_ABI, functionName: 'transfer', args: [to, units] }));
  private takesIn(
    call: Call,
    { from, units, validBefore, id, signature }: { from: Address; units: bigint; validBefore: bigint; id: Hex; signature: Hex },
  ): Promise<void> {
    const args = [from, this.address, units, 0n, validBefore, id, signature] as const;
    return this.says(call, encodeFunctionData({ abi: USDC_ABI, functionName: 'receiveWithAuthorization', args }));
  }
  private async pays(call: Call, all: Payments, { id, p }: { id: Hex; p: HeldPayment }): Promise<void> {
    all.set(id, { ...p, state: 2, refundsUntil: call.time + REFUND_TIME });
    await this.sends(call, p.partner, p.amount - p.ours);
    const topics = encodeEventTopics({ abi: PAY_ONCE_ABI, eventName: 'Paid', args: { id, partner: p.partner } });
    call.log(
      topics.flatMap((t) => t ?? []),
      encodeAbiParameters([uint], [p.amount]),
    );
  }

  async run(call: Call, all: Payments): Promise<Hex> {
    const no = (why: string) => new Reverted(`pay: ${why}`);
    const asked = decodeFunctionData({ abi: PAY_ONCE_ABI, data: call.data });
    const logs = (topics: readonly (Hex | Hex[] | null)[], data: Hex): void =>
      call.log(
        topics.flatMap((t) => t ?? []),
        data,
      );
    switch (asked.functionName) {
      case 'payments': {
        const p = all.get(lower(asked.args[0]));
        const result =
          p === undefined
            ? ([NOBODY, 0n, 0, NOBODY, 0n, 0n, 0n, 0n, false] as const)
            : ([p.payer, p.until, p.state, p.partner, p.refundsUntil, p.amount, p.ours, p.refunded, false] as const);
        return encodeFunctionResult({ abi: PAY_ONCE_ABI, functionName: 'payments', result });
      }
      case 'open': {
        const [t, validBefore, signature] = asked.args;
        const [payer, partner] = [lower(t.payer), lower(t.partner)];
        if (lower(t.guard) !== lower(NO_GUARD)) throw no('guard says no');
        if (payer === this.address || payer === partner) throw no('bad payer');
        if (partner === NOBODY || partner === this.address || partner === lower(this.token)) throw no('bad partner');
        if (t.amount <= 0n || t.ours >= t.amount) throw no('bad amount');
        if (t.until !== 0n && t.until <= call.time) throw no('too late');
        if (t.until > call.time + LONGEST_SPEND) throw no('waits too long');
        const id = lower(spendId(this.at, { ...t, payer: t.payer, partner: t.partner, guard: t.guard }));
        if (all.has(id)) throw no('exists');
        const p: HeldPayment = { payer, until: t.until, state: 1, partner, refundsUntil: 0n, amount: t.amount, ours: t.ours, refunded: 0n };
        all.set(id, p);
        await this.takesIn(call, { from: payer, units: t.amount, validBefore, id, signature });
        logs(
          encodeEventTopics({ abi: PAY_ONCE_ABI, eventName: 'Held', args: { id, payer, partner } }),
          encodeAbiParameters([uint, uint, uint], [t.amount, t.ours, t.until]),
        );
        if (t.until === 0n) await this.pays(call, all, { id, p });
        return id;
      }
      case 'take': {
        const id = lower(asked.args[0]);
        const p = all.get(id);
        if (p?.state !== 1) throw no('not waiting');
        if (call.time >= p.until) throw no('too late');
        if (!(await this.isBy(p.partner, paidTypedData(this.at, id), hexOf(asked.args[1])))) throw no('not the partner');
        await this.pays(call, all, { id, p });
        return '0x';
      }
      case 'giveBack': {
        const id = lower(asked.args[0]);
        const p = all.get(id);
        if (p?.state !== 1) throw no('not waiting');
        if (call.time < p.until && !(await this.isBy(p.partner, notPaidTypedData(this.at, id), hexOf(asked.args[1]))))
          throw no('still waiting');
        all.set(id, { ...p, state: 3 });
        await this.sends(call, p.payer, p.amount);
        logs(
          encodeEventTopics({ abi: PAY_ONCE_ABI, eventName: 'Returned', args: { id, payer: p.payer } }),
          encodeAbiParameters([uint], [p.amount]),
        );
        return '0x';
      }
      case 'refund': {
        const [given, back, validBefore, signature] = asked.args;
        const id = lower(given);
        const p = all.get(id);
        if (p?.state !== 2) throw no('no refund');
        if (call.time >= p.refundsUntil) throw no('too late');
        if (back <= 0n || back > p.amount - p.refunded) throw no('bad amount');
        const number = refundId({ id, before: p.refunded, back });
        const our = oursIn({ amount: p.amount, ours: p.ours, before: p.refunded, back });
        const refunded = p.refunded + back;
        all.set(id, { ...p, refunded });
        await this.takesIn(call, { from: p.partner, units: back - our, validBefore, id: number, signature });
        await this.sends(call, p.payer, back);
        logs(
          encodeEventTopics({ abi: PAY_ONCE_ABI, eventName: 'Refunded', args: { id, payer: p.payer } }),
          encodeAbiParameters([uint, uint, uint], [back, our, refunded]),
        );
        return '0x';
      }
      default:
        throw new Reverted(null);
    }
  }
}
