import { z } from 'zod';
import type { RewardChain } from './reward-payer.js';

export const TEST_PAY_FAULT_PATH = '/internal/test/pay-fault' as const;
export const PAY_FAULTS = ['lost_after_broadcast', 'unanswered', 'revert'] as const;
export type PayFault = (typeof PAY_FAULTS)[number];

export const REVERT_GAS = 30_000n;

export const payFaultInputSchema = z.object({ rewardKey: z.string().trim().min(1).max(200), fault: z.enum(PAY_FAULTS) }).strict();

export class PayFaults {
  private readonly faults = new Map<string, PayFault>();

  set(rewardKey: string, fault: PayFault): void {
    this.faults.set(rewardKey, fault);
  }

  take(rewardKey: string | undefined): PayFault | null {
    if (!rewardKey) return null;
    const fault = this.faults.get(rewardKey) ?? null;
    if (fault) this.faults.delete(rewardKey);
    return fault;
  }
}

export class PaySendLostError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PaySendLostError';
  }
}

export function withPayFaults(
  chain: RewardChain & { sendWithGas(from: string, to: string, units: bigint, gas: bigint): Promise<string> },
  faults: PayFaults,
): RewardChain {
  return {
    ...chain,
    async send(from, to, units, ref) {
      const fault = faults.take(ref?.rewardKey);
      if (fault === 'unanswered') throw new PaySendLostError('TEST: the send timed out and nothing reached the chain');
      if (fault === 'lost_after_broadcast') {
        await chain.send(from, to, units, ref);
        throw new PaySendLostError('TEST: the send timed out after the chain took it');
      }
      if (fault === 'revert') return chain.sendWithGas(from, to, units, REVERT_GAS);
      return chain.send(from, to, units, ref);
    },
  };
}
