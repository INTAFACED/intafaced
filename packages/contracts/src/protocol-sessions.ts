import { z } from 'zod';

export const PROTOCOL_SESSIONS_CONTRACT_VERSION = 1 as const;

export const SESSION_KEY_STATUSES = ['active', 'not_yet_valid', 'expired', 'revoked'] as const;
export type SessionKeyStatus = (typeof SESSION_KEY_STATUSES)[number];

export const protocolSessionsListInputSchema = z.object({ account: z.string().regex(/^0x[0-9a-fA-F]{40}$/) });
export const protocolSessionKeySchema = z.object({
  key: z.string(),
  targets: z.array(z.string()),
  selectors: z.array(z.string()),
  spendLimitWei: z.string(),
  spentWei: z.string(),
  validAfter: z.number().int(),
  validUntil: z.number().int(),
  status: z.enum(SESSION_KEY_STATUSES),
  grantedBlock: z.string(),
  lastUsedAt: z.string().nullable(),
});
export const protocolSessionsListSchema = z.object({
  account: z.string(),
  chainId: z.number().int(),
  deployed: z.boolean(),
  blockNumber: z.string(),
  blockTime: z.string(),
  logsFromBlock: z.string(),
  keys: z.array(protocolSessionKeySchema),
});
export type ProtocolSessionKey = z.infer<typeof protocolSessionKeySchema>;
export type ProtocolSessionsList = z.infer<typeof protocolSessionsListSchema>;
