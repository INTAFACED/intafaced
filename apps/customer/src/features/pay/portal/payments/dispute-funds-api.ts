import { z } from 'zod';
import type { PortalTools } from '../api-tools';
import { disputeFundsSchema, PAY_MERCHANT_OPS_DISPUTES_FUNDS } from '@intafaced/contracts/pay-merchant-ops-procedures';

export type DisputeFunds = z.infer<typeof disputeFundsSchema>;

export const disputeFundsApi = ({ queryRecord }: PortalTools) => ({
  disputeFunds: (disputeId: string, signal?: AbortSignal) => queryRecord(PAY_MERCHANT_OPS_DISPUTES_FUNDS, { disputeId }, signal),
});
export { disputeFundsSchema };
