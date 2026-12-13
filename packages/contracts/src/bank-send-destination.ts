import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';
import type { ServiceName } from './service-keys.js';

export const BANK_SEND_DESTINATION_PROCEDURE = 'ramps.destinations.sendable' as const;

export const BANK_SEND_DESTINATION_CALLERS: readonly ServiceName[] = ['svc-pay'];

export const bankSendDestinationInputSchema = z
  .object({
    userId: z.string().min(1).max(128),
    assetId: assetIdSchema.regex(/^[A-Za-z0-9]{1,16}$/),
    network: z.string().regex(/^[a-z0-9][a-z0-9_-]{1,31}$/),
    ref: z.string().min(1).max(256),
  })
  .strict();
export type BankSendDestinationInput = z.infer<typeof bankSendDestinationInputSchema>;

export const BANK_SEND_DESTINATION_STATES = [
  'ready',
  'not_saved',
  'other_network',
  'locked',
  'blocked',
  'approval_pending',
  'cooling_unset',
  'cooling',
] as const;
export type BankSendDestinationState = (typeof BANK_SEND_DESTINATION_STATES)[number];

export const bankSendDestinationSchema = z
  .object({
    state: z.enum(BANK_SEND_DESTINATION_STATES),
    destinationId: z.string().guid().nullable(),
    coolingOffEndsAt: z.string().nullable(),
  })
  .strict();
export type BankSendDestination = z.infer<typeof bankSendDestinationSchema>;

export type BankSendDestinationResult =
  BankSendDestination | { readonly state: 'unavailable'; readonly code: 'bank.send_destination_unavailable' };

export interface BankSendDestinationPort {
  check(input: BankSendDestinationInput): Promise<BankSendDestinationResult>;
}
