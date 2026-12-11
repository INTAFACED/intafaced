import { z } from 'zod';

export const PROTOCOL_FEE_POLICY_UNSET = 'protocol.fee_policy_unset' as const;
export const PROTOCOL_NOT_FACTORY_POOL = 'protocol.not_factory_pool' as const;

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const height = z.string().regex(/^(0|[1-9][0-9]*)$/);

export const FEE_SHARE_TOTAL_BPS = 10_000 as const;

export const protocolFeeShareSchema = z
  .object({
    to: z.enum(['liquidity_providers', 'creator', 'platform', 'governance']),
    bps: z.number().int().min(0).max(FEE_SHARE_TOTAL_BPS),
  })
  .strict();
export type ProtocolFeeShare = z.infer<typeof protocolFeeShareSchema>;

export const protocolPoolFeesOutputSchema = z
  .object({
    pool: address,
    factory: address,
    feeBps: z.number().int().min(0).max(1000),
    shares: z.array(protocolFeeShareSchema).min(1),
    thirdShare: z.boolean(),
    contract: z.enum(['ConstantProductPool v1', 'LiquidityPool v2']),
    blockNumber: height,
  })
  .strict();
export type ProtocolPoolFees = z.infer<typeof protocolPoolFeesOutputSchema>;

export const PROTOCOL_FEE_POLICY_FIELDS = [
  'protocol share per pool class (percent of the swap fee)',
  'which pools are enabled',
  'collector address per network',
  'release thresholds',
] as const;

export const protocolPoolFeesInputSchema = z.object({ pool: address }).strict();
export const protocolRequestProtocolFeeInputSchema = protocolPoolFeesInputSchema;
