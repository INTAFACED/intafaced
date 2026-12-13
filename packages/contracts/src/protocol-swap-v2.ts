import { z } from 'zod';
import { protocolSwapTokenSchema, protocolTypedDataSchema, protocolUnsignedCallSchema } from './protocol-swap.js';

const units = z.string().regex(/^(0|[1-9][0-9]*)$/);
const positive = z.string().regex(/^[1-9][0-9]{0,77}$/);
const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const signature = z.string().regex(/^0x[0-9a-fA-F]{130}$/);

export const ROUTER_V2_UNSET = 'protocol.router_v2_unset' as const;
export const PERMIT_LIFETIME_UNSET = 'protocol.permit.lifetime_unset' as const;
export const PERMIT_LIFETIME_OVER_CAP = 'protocol.permit.lifetime_over_cap' as const;
export const PERMIT_NOT_SUPPORTED = 'protocol.permit.not_supported' as const;
export const PERMIT_ALLOWANCE_EXPIRED = 'protocol.permit.allowance_expired' as const;
export const PERMIT_ALLOWANCE_LOW = 'protocol.permit.allowance_low' as const;
export const ROUTE_MAX_HOPS_UNSET = 'dex.route.max_hops_unset' as const;
export const ROUTE_OVER_MAX_HOPS = 'dex.route.over_max_hops' as const;
export const ROUTE_NO_PATH = 'dex.route.no_path' as const;
export const DEADLINE_REQUIRED = 'protocol.deadline_required' as const;
export const DEADLINE_PAST = 'protocol.deadline_past' as const;
export const HOP_BELOW_MIN = 'protocol.swap.hop_below_min' as const;

export const protocolApprovalRouteSchema = z.enum(['native_permit', 'permit_contract', 'approve_only']);
export type ProtocolApprovalRoute = z.infer<typeof protocolApprovalRouteSchema>;

export const protocolSwapV2SettingsSchema = z
  .object({
    router: address,
    sovereignPermit: address,
    wrappedNative: protocolSwapTokenSchema,
    permitLifetimeCapSeconds: z.number().int().positive().nullable(),
    maxPathHops: z.number().int().positive(),
  })
  .strict();
export type ProtocolSwapV2Settings = z.infer<typeof protocolSwapV2SettingsSchema>;

export const protocolApprovalRouteOutputSchema = z
  .object({
    token: address,
    route: protocolApprovalRouteSchema,
    routerAllowance: units,
    permitContractAllowance: units,
    standing: z
      .object({ amount: units, expiration: units, nonce: z.number().int().min(0) })
      .strict()
      .nullable(),
    blockNumber: units,
    blockTime: units,
  })
  .strict();
export type ProtocolApprovalRouteOutput = z.infer<typeof protocolApprovalRouteOutputSchema>;

export const protocolBuildPermitInputSchema = z
  .object({
    owner: address,
    token: address,
    amount: positive,
    mode: z.enum(['exact', 'standing']),
    expiresAt: positive,
  })
  .strict();
export type ProtocolBuildPermitInput = z.infer<typeof protocolBuildPermitInputSchema>;

export const protocolBuildPermitOutputSchema = z
  .object({
    mode: z.enum(['exact', 'standing']),
    route: protocolApprovalRouteSchema,
    token: address,
    amount: units,
    expiresAt: units,
    tokenPermit: protocolTypedDataSchema.nullable(),
    standing: protocolTypedDataSchema.nullable(),
    approveCalls: z.array(protocolUnsignedCallSchema),
  })
  .strict();
export type ProtocolBuildPermitOutput = z.infer<typeof protocolBuildPermitOutputSchema>;

export const protocolPathsInputSchema = z
  .object({
    tokenIn: address,
    tokenOut: address,
    kind: z.enum(['exact_in', 'exact_out']),
    amount: positive,
    hops: z.number().int().positive(),
    maxHops: z.number().int().positive().nullable(),
  })
  .strict();
export type ProtocolPathsInput = z.infer<typeof protocolPathsInputSchema>;

export const protocolPathHopSchema = z
  .object({ pool: address, tokenIn: address, tokenOut: address, amountIn: units, amountOut: units })
  .strict();

export const protocolPathOutputSchema = z
  .object({
    kind: z.enum(['exact_in', 'exact_out']),
    path: z.array(address).min(2),
    pools: z.array(address).min(1),
    hops: z.array(protocolPathHopSchema).min(1),
    amountIn: units,
    amountOut: units,
    blockNumber: units,
    blockTime: units,
  })
  .strict();
export type ProtocolPathOutput = z.infer<typeof protocolPathOutputSchema>;

export const protocolBuildSwapV2InputSchema = z
  .object({
    owner: address,
    kind: z.enum(['exact_in', 'exact_out']),
    path: z.array(address).min(2),
    pools: z.array(address).min(1),
    amount: positive,
    slippageBps: z.number().int().min(0).max(10_000),
    deadline: units,
    pull: z.enum(['allowance', 'standing', 'native']),
    unwrapOut: z.boolean().default(false),
    tokenPermit: z.object({ value: positive, deadline: positive, signature }).strict().optional(),
    standing: z
      .object({ amount: positive, expiration: positive, nonce: z.number().int().min(0), sigDeadline: positive, signature })
      .strict()
      .optional(),
    minOutPerHop: z.array(positive).optional(),
    maxIn: positive.optional(),
    maxHops: z.number().int().positive().nullable().default(null),
    simulate: z.boolean().default(false),
  })
  .strict();
export type ProtocolBuildSwapV2Input = z.infer<typeof protocolBuildSwapV2InputSchema>;

export const protocolBuildSwapV2OutputSchema = z
  .object({
    call: protocolUnsignedCallSchema,
    kind: z.enum(['exact_in', 'exact_out']),
    path: z.array(address),
    pools: z.array(address),
    minOutPerHop: z.array(units),
    amountIn: units,
    amountOut: units,
    quoted: z.array(units),
    deadline: units,
    blockNumber: units,
    gas: units.nullable(),
  })
  .strict();
export type ProtocolBuildSwapV2Output = z.infer<typeof protocolBuildSwapV2OutputSchema>;
