import { z } from 'zod';
import type { ServiceName } from './service-keys.js';

export const PAY_WITHDRAWAL_ADDRESSES_PATH = '/internal/withdrawals/addresses' as const;

export const PAY_WITHDRAWAL_ADDRESSES_CALLERS: readonly ServiceName[] = ['svc-bank'];

export const PAY_WITHDRAWAL_ADDRESSES_MAX = 500;

export const payWithdrawalAddressesInputSchema = z
  .object({
    userId: z.string().min(1).max(128),
    withdrawalIds: z.array(z.string().uuid()).min(1).max(PAY_WITHDRAWAL_ADDRESSES_MAX),
  })
  .strict();
export type PayWithdrawalAddressesInput = z.infer<typeof payWithdrawalAddressesInputSchema>;

export const payWithdrawalAddressesReplySchema = z
  .object({
    addresses: z
      .array(z.object({ withdrawalId: z.string().uuid(), address: z.string().min(1).max(256) }).strict())
      .max(PAY_WITHDRAWAL_ADDRESSES_MAX),
  })
  .strict();
export type PayWithdrawalAddressesReply = z.infer<typeof payWithdrawalAddressesReplySchema>;

export interface PayWithdrawalAddressesPort {
  addressesFor(userId: string, withdrawalIds: readonly string[]): Promise<ReadonlyMap<string, string> | null>;
}
