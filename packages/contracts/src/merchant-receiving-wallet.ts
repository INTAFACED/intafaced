import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';

export const RECEIVING_WALLET_FAMILIES = ['evm'] as const;
export const receivingWalletFamilySchema = z.enum(RECEIVING_WALLET_FAMILIES);

export const extendedPublicKeySchema = z
  .string()
  .trim()
  .regex(/^[1-9A-HJ-NP-Za-km-z]{100,120}$/, 'an extended public key, starting xpub');

export const receivingWalletGetInputSchema = z.object({}).strict();

export const receivingWalletPendingSchema = z
  .object({
    family: receivingWalletFamilySchema,
    extendedPublicKey: z.string(),
    firstAddress: z.string(),
    activatesAt: z.string().datetime(),
  })
  .strict();
export type ReceivingWalletPending = z.infer<typeof receivingWalletPendingSchema>;

export const receivingWalletSchema = z
  .object({
    set: z.boolean(),
    family: receivingWalletFamilySchema.nullable(),
    extendedPublicKey: z.string().nullable(),
    firstAddress: z.string().nullable(),
    savedAt: z.string().datetime().nullable(),
    version: z.number().int().min(0),
    pending: receivingWalletPendingSchema.nullable(),
  })
  .strict();
export type ReceivingWallet = z.infer<typeof receivingWalletSchema>;

export const receivingWalletSaveInputSchema = z
  .object({
    requestId: z.string().guid(),
    expectedVersion: z.number().int().min(0),
    family: receivingWalletFamilySchema,
    extendedPublicKey: z.string().trim().min(1).max(200),
    stepUpApprovalId: z.string().max(128).nullish(),
  })
  .strict();
export type ReceivingWalletSaveInput = z.infer<typeof receivingWalletSaveInputSchema>;

export const receivingWalletSavedSchema = z.object({ wallet: receivingWalletSchema, replayed: z.boolean() }).strict();

export const receivingWalletCancelPendingInputSchema = z.object({}).strict();
export const receivingWalletCancelledSchema = z.object({ wallet: receivingWalletSchema, cancelled: z.boolean() }).strict();

export const outsideFundsGetInputSchema = z.object({}).strict();
export const outsideFundsRowSchema = z
  .object({
    assetId: assetIdSchema,
    holder: z.enum(['own_wallet', 'partner']),
    source: z.enum(['chain', 'partner']),
    clearing: z.string(),
    available: z.string(),
    asOf: z.string().datetime(),
    payments: z.number().int().min(1),
  })
  .strict();
export const outsideFundsSchema = z.object({ rows: z.array(outsideFundsRowSchema) }).strict();
export type OutsideFunds = z.infer<typeof outsideFundsSchema>;
