import { z } from 'zod';

export const BRIDGE_ROUTES_UNSET = 'bridge.routes_unset';
export const BRIDGE_ROUTES_INVALID = 'bridge.routes_invalid';

export const BRIDGE_ROUTE_KIND_FORBIDDEN = 'bridge.route_kind_forbidden';

const chainEnd = z
  .object({
    chainId: z.number().int().positive(),
    name: z.string().min(1).max(80),
    kind: z.enum(['testnet', 'local']),
  })
  .strict();

export const bridgeRouteSchema = z
  .object({
    from: chainEnd,
    to: chainEnd,
    token: z.string().min(1).max(16),
    provider: z.string().min(1).max(80).nullable(),
  })
  .strict();
export type BridgeRoute = z.infer<typeof bridgeRouteSchema>;

export const bridgeRoutesListOutputSchema = z.object({ routes: z.array(bridgeRouteSchema).min(1) }).strict();
export type BridgeRoutesListOutput = z.infer<typeof bridgeRoutesListOutputSchema>;

export const BRIDGE_PROVIDER_UNSET = 'bridge.provider_unset';
export const BRIDGE_ROUTE_UNKNOWN = 'bridge.route_unknown';
export const BRIDGE_AMOUNT_INVALID = 'bridge.amount_invalid';
export const BRIDGE_TRANSFER_NOT_FOUND = 'bridge.transfer_not_found';
export const BRIDGE_BURN_MISMATCH = 'bridge.burn_mismatch';
export const BRIDGE_KEY_CONFLICT = 'bridge.key_conflict';
export const BRIDGE_TOO_MANY_WAITING = 'bridge.too_many_waiting';
export const BRIDGE_UNREACHABLE = 'bridge.unreachable';
export const BRIDGE_NOT_LEAVABLE = 'bridge.not_leavable';

const evmAddress = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const txHash = z.string().regex(/^0x[0-9a-fA-F]{64}$/);

export const bridgeCallSchema = z
  .object({ chainId: z.number().int().positive(), to: evmAddress, data: z.string().regex(/^0x([0-9a-fA-F]{2})*$/) })
  .strict();
export type BridgeCall = z.infer<typeof bridgeCallSchema>;

export const bridgeTransferStateSchema = z.enum(['awaiting_burn', 'left', 'burn_submitted', 'mint_ready', 'minted']);
export type BridgeTransferState = z.infer<typeof bridgeTransferStateSchema>;

export const bridgeTransferSchema = z
  .object({
    id: z.string().uuid(),
    intentId: txHash,
    wallet: evmAddress,
    from: z.object({ chainId: z.number().int().positive(), name: z.string() }).strict(),
    to: z.object({ chainId: z.number().int().positive(), name: z.string() }).strict(),
    token: z.string(),
    amount: z.string(),
    provider: z.string().nullable(),
    state: bridgeTransferStateSchema,
    burnTx: txHash.nullable(),
    burnCall: bridgeCallSchema.nullable(),
    mintCall: bridgeCallSchema.nullable(),
    createdAt: z.string(),
  })
  .strict();
export type BridgeTransfer = z.infer<typeof bridgeTransferSchema>;

export const bridgeTransferStartInputSchema = z
  .object({
    wallet: evmAddress,
    fromChainId: z.number().int().positive(),
    toChainId: z.number().int().positive(),
    asset: z.string().min(1).max(16),
    amount: z.string().min(1).max(40),
    clientKey: z.string().regex(/^[A-Za-z0-9:_-]{8,80}$/),
  })
  .strict();
export const bridgeTransferBurnInputSchema = z.object({ wallet: evmAddress, id: z.string().uuid(), txHash }).strict();
export const bridgeTransferLeaveInputSchema = z.object({ wallet: evmAddress, id: z.string().uuid() }).strict();
export const bridgeTransfersListInputSchema = z.object({ wallet: evmAddress }).strict();
export const bridgeTransfersListOutputSchema = z.object({ transfers: z.array(bridgeTransferSchema) }).strict();
