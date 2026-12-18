import { z } from 'zod';

export const ESCROW_NOT_DEPLOYED = 'protocol.escrow_not_deployed' as const;
export const ESCROW_JUDGE_UNSET = 'protocol.escrow_judge_unset' as const;
export const ESCROW_AMOUNT_INVALID = 'protocol.escrow_amount_invalid' as const;
export const ESCROW_DEAL_NOT_FOUND = 'protocol.escrow_deal_not_found' as const;
export const ESCROW_AUDIT_EXTERNAL = 'audit.external' as const;

const units = z.string().regex(/^[1-9][0-9]*$/);
const unitsOrZero = z.string().regex(/^(0|[1-9][0-9]*)$/);
const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const hex = z.string().regex(/^0x([0-9a-fA-F]{2})*$/);
const dealId = z.string().regex(/^[1-9][0-9]{0,77}$/);

export const protocolEscrowStatusOutputSchema = z
  .object({
    testnet: z
      .object({
        chainId: z.number().int().positive(),
        label: z.string().min(1),
        deployed: z.boolean(),
        escrow: address.nullable(),
        judge: address.nullable(),
        blocker: z.enum([ESCROW_NOT_DEPLOYED, ESCROW_JUDGE_UNSET]).nullable(),
      })
      .strict(),
    mainnet: z.object({ available: z.literal(false), blocker: z.literal(ESCROW_AUDIT_EXTERNAL) }).strict(),
    audited: z.literal(false),
  })
  .strict();
export type ProtocolEscrowStatus = z.infer<typeof protocolEscrowStatusOutputSchema>;

export const protocolEscrowDealStateSchema = z.enum(['open', 'locked', 'paid', 'disputed', 'released', 'refunded']);
export type ProtocolEscrowDealState = z.infer<typeof protocolEscrowDealStateSchema>;

export const protocolEscrowDealInputSchema = z.object({ dealId }).strict();
export const protocolEscrowDealOutputSchema = z
  .object({
    dealId,
    chainId: z.number().int().positive(),
    escrow: address,
    seller: address,
    buyer: address,
    token: address,
    amount: units,
    held: unitsOrZero,
    arbiter: address.nullable(),
    paymentWindowSeconds: z.number().int().positive(),
    paymentDeadline: z.number().int().positive().nullable(),
    orderRef: z.string().regex(/^0x[0-9a-f]{64}$/),
    state: protocolEscrowDealStateSchema,
    disputedBy: address.nullable(),
    pendingRuling: z.object({ judge: address, releaseToBuyer: z.boolean() }).strict().nullable(),
    chainTime: z.number().int().nonnegative(),
    audited: z.literal(false),
  })
  .strict();
export type ProtocolEscrowDeal = z.infer<typeof protocolEscrowDealOutputSchema>;

export const protocolEscrowBuildInputSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('open'),
      buyer: address,
      token: address,
      amount: units,
      paymentWindowSeconds: z.number().int().positive().max(4_294_967_295),
      orderId: z.string().guid(),
    })
    .strict(),
  z.object({ action: z.literal('approve'), token: address, amount: units }).strict(),
  z.object({ action: z.enum(['lock', 'markPaid', 'release', 'refund', 'returnToSeller', 'dispute']), dealId }).strict(),
  z.object({ action: z.literal('rule'), dealId, releaseToBuyer: z.boolean() }).strict(),
]);
export type ProtocolEscrowBuildInput = z.infer<typeof protocolEscrowBuildInputSchema>;

export const protocolEscrowBuildOutputSchema = z
  .object({ chainId: z.number().int().positive(), to: address, data: hex, value: z.literal('0'), summary: z.string().min(1) })
  .strict();
export type ProtocolEscrowBuild = z.infer<typeof protocolEscrowBuildOutputSchema>;
