import { z } from 'zod';
import { VOUCHER_STATES } from './campaigns-catalogue.js';

const id = z.string().min(1).max(128);
const iso = z.string().datetime({ offset: true });

export const voucherDeactivateInputSchema = z.object({ voucherId: id }).strict();

export const watchVoucherSchema = z.object({
  id,
  codeLastFour: z.string(),
  state: z.enum(VOUCHER_STATES),
  batchId: id.nullable(),
  claimedBy: z.string().nullable(),
  claimedAt: iso.nullable(),
  issuedAt: iso,
});
export type WatchVoucher = z.infer<typeof watchVoucherSchema>;
