import { z } from 'zod';

export const GAS_PERCENTILES_UNSET = 'protocol.gas_percentiles_unset' as const;

const wei = z.string().regex(/^(0|[1-9][0-9]*)$/);

export const protocolGasPriceOutputSchema = z
  .object({
    asOf: z.string().datetime(),
    chainId: z.number().int().positive(),
    blocks: z.number().int().positive(),
    percentiles: z.tuple([z.number().int().min(0).max(100), z.number().int().min(0).max(100), z.number().int().min(0).max(100)]),
    gasPriceWei: wei,
    baseFeePerGasWei: wei.nullable(),
    priorityFeeWei: z
      .object({
        low: wei,
        average: wei,
        high: wei,
      })
      .strict()
      .nullable(),
  })
  .strict();

export type ProtocolGasPrice = z.infer<typeof protocolGasPriceOutputSchema>;
