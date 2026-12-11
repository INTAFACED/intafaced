import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';
import type { ServiceName } from './service-keys.js';

export const BANK_OWN_SPACES_PROCEDURE = 'spaces.ownedAccounts' as const;

export const BANK_OWN_SPACES_CALLERS: readonly ServiceName[] = ['svc-tax'];

export const bankOwnSpacesInputSchema = z
  .object({
    userId: z.string().min(1).max(128),
  })
  .strict();
export type BankOwnSpacesInput = z.infer<typeof bankOwnSpacesInputSchema>;

export const bankOwnSpaceSchema = z
  .object({
    spaceId: z.string().guid(),
    assetId: assetIdSchema.min(1),
    name: z.string().min(1),
    archived: z.boolean(),
  })
  .strict();
export type BankOwnSpace = z.infer<typeof bankOwnSpaceSchema>;

export const bankOwnSpacesSchema = z.object({ spaces: z.array(bankOwnSpaceSchema) }).strict();
export type BankOwnSpaces = z.infer<typeof bankOwnSpacesSchema>;

export type BankOwnSpacesResult =
  | { readonly state: 'read'; readonly spaces: readonly BankOwnSpace[] }
  | { readonly state: 'unavailable'; readonly code: 'bank.own_spaces_unavailable' };

export interface BankOwnSpacesPort {
  list(input: BankOwnSpacesInput): Promise<BankOwnSpacesResult>;
}
