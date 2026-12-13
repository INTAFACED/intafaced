import { z } from 'zod';
import { REWARD_STATES } from './campaigns-rewards.js';

export const RISK_REFUSAL_CODES = [
  'campaigns.risk_threshold_unset',
  'campaigns.appeal_window_unset',
  'campaigns.appeal_window_closed',
  'campaigns.appeal_not_open',
  'campaigns.appeal_same_person',
  'campaigns.risk_case_unknown',
  'campaigns.risk_reward_not_held',
] as const;

const id = z.string().min(1).max(128);
const uuid = z.string().uuid();
const iso = z.string().datetime({ offset: true });
const decimal = z.string().regex(/^(0|[1-9]\d{0,19})(\.\d{1,18})?$/);
const reason = z.string().trim().min(3).max(500);

export const RISK_SIGNAL_KINDS = ['duplicate_account', 'device', 'anti_churn'] as const;
export type RiskSignalKind = (typeof RISK_SIGNAL_KINDS)[number];

const subject = z.string().regex(/^[A-Za-z0-9_.:-]{3,128}$/);

export const riskSignalInputSchema = z.object({
  kind: z.enum(RISK_SIGNAL_KINDS),
  subject,
  accountIds: z.array(uuid).min(1).max(20),
  note: z.string().trim().max(500).optional(),
});
export type RiskSignalInput = z.infer<typeof riskSignalInputSchema>;

export const riskSignalSchema = z.object({
  kind: z.enum(RISK_SIGNAL_KINDS),
  subject: z.string(),
  accountId: uuid,
  sharedWith: z.array(uuid),
  note: z.string().nullable(),
  recordedBy: z.string(),
  at: iso,
});
export type RiskSignal = z.infer<typeof riskSignalSchema>;

export const riskSignalResultSchema = z.object({
  recorded: z.array(z.object({ accountId: uuid, created: z.boolean() })),
});
export type RiskSignalResult = z.infer<typeof riskSignalResultSchema>;

export const RISK_STANDINGS = ['held', 'watching', 'unset'] as const;
export type RiskStanding = (typeof RISK_STANDINGS)[number];

export const riskRewardSchema = z.object({
  rewardKey: z.string(),
  campaignId: id,
  asset: z.string(),
  amount: decimal,
  state: z.enum(REWARD_STATES),
  reason: z.string().nullable(),
  paidChainTx: z.string().nullable(),
});
export type RiskReward = z.infer<typeof riskRewardSchema>;

export const riskActionSchema = z.object({
  action: z.enum(['withhold', 'revoke', 'cancel', 'record_paid', 'appeal', 'appeal_decided']),
  rewardKey: z.string().nullable(),
  amount: decimal.nullable(),
  actor: z.string(),
  reason: z.string().nullable(),
  ledgerTxId: z.string().nullable(),
  at: iso,
});
export type RiskAction = z.infer<typeof riskActionSchema>;

export const APPEAL_OUTCOMES = ['upheld', 'overturned'] as const;

export const riskAppealSchema = z.object({
  filedAt: iso,
  text: z.string(),
  decidedBy: z.string().nullable(),
  outcome: z.enum(APPEAL_OUTCOMES).nullable(),
  decisionReason: z.string().nullable(),
  decidedAt: iso.nullable(),
});

export const riskCaseSchema = z.object({
  accountId: uuid,
  standing: z.enum(RISK_STANDINGS),
  threshold: z.number().int().positive().nullable(),
  signals: z.array(riskSignalSchema),
  causes: z.array(z.string()),
  rewards: z.array(riskRewardSchema),
  flagged: z.boolean(),
  revokedBy: z.string().nullable(),
  revokedAt: iso.nullable(),
  appealUntil: iso.nullable(),
  paidUnrecoverable: z.array(z.object({ asset: z.string(), amount: decimal })),
  appeal: riskAppealSchema.nullable(),
  actions: z.array(riskActionSchema),
});
export type RiskCase = z.infer<typeof riskCaseSchema>;

export const riskQueueRowSchema = z.object({
  accountId: uuid,
  standing: z.enum(RISK_STANDINGS),
  kinds: z.array(z.enum(RISK_SIGNAL_KINDS)),
  signals: z.number().int().min(0),
  causes: z.array(z.string()),
  flagged: z.boolean(),
  lastAt: iso,
});
export const riskQueueSchema = z.object({
  threshold: z.number().int().positive().nullable(),
  appealWindowSeconds: z.number().int().positive().nullable(),
  rows: z.array(riskQueueRowSchema),
});
export type RiskQueue = z.infer<typeof riskQueueSchema>;

export const riskCaseInputSchema = z.object({ accountId: uuid });
export const riskWithholdInputSchema = z.object({ rewardKey: z.string().min(1).max(300), reason });
export const riskRevokeInputSchema = z.object({ accountId: uuid, reason });
export const riskAppealInputSchema = z.object({ text: z.string().trim().min(10).max(2000) });
export const riskAppealDecideInputSchema = z.object({ accountId: uuid, outcome: z.enum(APPEAL_OUTCOMES), reason });

export const myRiskCaseSchema = z.object({
  flagged: z.boolean(),
  revokedAt: iso.nullable(),
  appealUntil: iso.nullable(),
  appeal: riskAppealSchema.nullable(),
});
export type MyRiskCase = z.infer<typeof myRiskCaseSchema>;
