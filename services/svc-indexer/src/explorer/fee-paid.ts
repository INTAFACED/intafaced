import { z } from 'zod';

const quantity = z.union([
  z.bigint(),
  z
    .string()
    .regex(/^0x[0-9a-f]+$/i)
    .transform(BigInt),
]);
const receiptSchema = z.object({
  type: z.unknown().optional(),
  gasUsed: quantity,
  effectiveGasPrice: quantity,
  l1Fee: quantity.nullish(),
  operatorFeeScalar: quantity.nullish(),
  operatorFeeConstant: quantity.nullish(),
});

/**
 * All that a transaction cost whoever sent it, in wei, from its receipt. Null: the receipt doesn't tell all of it.
 *
 * External: a network of the OP kind, such as Base, takes `l1Fee` on top of the gas for writing to the main chain. It can add an operator's fee,
 * and a transaction with blobs pays for those: neither is summed up in the receipt, so where one applies nothing is said.
 */
export function feePaid(receipt: unknown): bigint | null {
  const read = receiptSchema.safeParse(receipt);
  if (!read.success) return null;
  const { type, gasUsed, effectiveGasPrice, l1Fee, operatorFeeScalar, operatorFeeConstant } = read.data;
  if (operatorFeeScalar || operatorFeeConstant || type === 'eip4844' || type === '0x3') return null;
  return gasUsed * effectiveGasPrice + (l1Fee ?? 0n);
}
