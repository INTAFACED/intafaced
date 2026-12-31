import { z } from 'zod';
import { kycLadderLevelSchema } from './identity-kyc-levels.js';
import { P2P_DELIST_REASONS } from './p2p-delist.js';
import { P2P_FIELD_KEY, P2P_RULE_CLASS } from './p2p-rule-class.js';

export const deviceAuthorisationSchema = z.object({
  flowId: z.string().guid(),
  secret: z.string().min(16).max(128),
  expiresAt: z.string().datetime({ offset: true }),
  mailed: z.boolean(),
  recoveryCodesLeft: z.number().int().min(0).optional(),
});
export const secondStepSchema = z.object({
  totp: z.boolean(),
  passkey: z
    .object({
      challenge: z.string().min(1),
      timeout: z.number().optional(),
      rpId: z.string().optional(),
      allowCredentials: z
        .array(z.object({ id: z.string().min(1), type: z.literal('public-key'), transports: z.array(z.string()).optional() }))
        .min(1),
      userVerification: z.enum(['required', 'preferred', 'discouraged']).optional(),
    })
    .nullable(),
});
const limitDecimal = z.string().regex(/^(0|[1-9]\d*)(\.\d+)?$/);
export const p2pLimitSchema = z.object({
  until: z.string().datetime().nullable(),
  cap: limitDecimal.optional(),
  min: limitDecimal.optional(),
  max: limitDecimal.optional(),
  remaining: limitDecimal.optional(),
  windowHours: limitDecimal.optional(),
  available: limitDecimal.optional(),
  shortBy: limitDecimal.optional(),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .optional(),
  openTradeIds: z.array(z.string().guid()).max(50).optional(),
  openTrades: limitDecimal.optional(),
  reason: z.enum(P2P_DELIST_REASONS).optional(),
  ruleClass: z.string().regex(P2P_RULE_CLASS).optional(),
  field: z.string().regex(P2P_FIELD_KEY).optional(),
  check: z
    .string()
    .regex(/^[a-z][a-z_]{0,39}$/)
    .optional(),
  current: z
    .string()
    .regex(/^[A-Za-z0-9.]{1,40}$/)
    .optional(),
  required: z
    .string()
    .regex(/^[A-Za-z0-9.]{1,40}$/)
    .optional(),
});

/** One place in a text somebody wrote, and why it was refused. `line` counts from 1; null: it is about what isn't there. */
export const textProblemSchema = z.object({ line: z.number().int().min(0).nullable(), text: z.string(), why: z.string() });
/** A whole text near the one that was refused, and what stands otherwise in it. */
export const textOfferSchema = z.object({ kind: z.string(), text: z.string().min(1), changed: z.array(z.string()).min(1) });

export const errorEnvelopeSchema = z
  .object({
    error: z
      .union([
        z.string(),
        z
          .object({
            message: z.string().optional(),
            code: z.union([z.string(), z.number()]).optional(),
            data: z
              .object({
                code: z.string().optional(),
                intafacedCode: z.string().optional(),
                requestId: z.string().optional(),
                retryAfterSeconds: z.number().int().positive().optional(),
                accountState: z.enum(['frozen', 'closed']).optional().catch(undefined),
                requiredTier: kycLadderLevelSchema.optional().catch(undefined),
                p2pLimit: p2pLimitSchema.optional().catch(undefined),
                deviceAuthorisation: deviceAuthorisationSchema.optional().catch(undefined),
                secondStep: secondStepSchema.optional().catch(undefined),
                cause: z.object({ code: z.string().optional() }).passthrough().optional(),
              })
              .passthrough()
              .optional(),
          })
          .passthrough(),
      ])
      .optional(),
    message: z.string().optional(),
    code: z.string().optional(),
    retryAfterSeconds: z.number().int().positive().optional().catch(undefined),
    intafacedCode: z.string().optional(),
    requiredTier: kycLadderLevelSchema.optional().catch(undefined),
    name: z.string().optional(),
    sent: z.literal(false).optional().catch(undefined),
    problems: z.array(textProblemSchema).max(200).optional().catch(undefined),
    offers: z.array(textOfferSchema).max(20).optional().catch(undefined),
    waitSeconds: z.number().int().nonnegative().optional().catch(undefined),
    understood: z.array(z.string()).max(50).optional().catch(undefined),
    wouldLose: z
      .array(z.object({ ideaId: z.string(), name: z.string() }))
      .max(200)
      .optional()
      .catch(undefined),
    costsNothing: z.object({ from: z.string(), to: z.string() }).optional().catch(undefined),
  })
  .passthrough();

export const resultEnvelopeSchema = z.object({ result: z.object({ data: z.unknown() }) });
