import { z } from 'zod';

const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/;

export const spineIdSchema = z
  .string()
  .min(1)
  .max(200)
  .refine(
    (value) => value.trim() === value && !CONTROL_CHARACTER.test(value),
    'identifier must be trimmed and contain no control characters',
  );
export type SpineId = z.infer<typeof spineIdSchema>;

export const spineVersionSchema = spineIdSchema;
export type SpineVersion = z.infer<typeof spineVersionSchema>;

export const authorityOriginSchema = z.enum(['HUMAN_SESSION', 'API_CREDENTIAL', 'SERVICE', 'OPERATOR']);

const authorityAttributionSchema = z.object({
  legalOwnerId: spineIdSchema,
  accountId: spineIdSchema,
  subAccountId: spineIdSchema,
  actorId: spineIdSchema,
  origin: authorityOriginSchema,
  sessionId: spineIdSchema.nullable(),
  credentialId: spineIdSchema.nullable(),
  grantId: spineIdSchema,
  grantVersion: spineVersionSchema,
  mandateId: spineIdSchema.nullable(),
  decidedAt: z.string().datetime({ offset: true }),
  freshnessAt: z.string().datetime({ offset: true }),
});

export const authorityEvidenceSchema = z
  .discriminatedUnion('decision', [
    authorityAttributionSchema.extend({ decision: z.literal('AUTHORIZED'), reasonCode: z.null() }),
    authorityAttributionSchema.extend({ decision: z.literal('REFUSED'), reasonCode: spineIdSchema }),
    authorityAttributionSchema.extend({ decision: z.literal('STALE'), reasonCode: spineIdSchema }),
    authorityAttributionSchema.extend({ decision: z.literal('UNAVAILABLE'), reasonCode: spineIdSchema }),
  ])
  .superRefine((evidence, context) => {
    const sessionOrigin = evidence.origin === 'HUMAN_SESSION' || evidence.origin === 'OPERATOR';
    if (sessionOrigin && evidence.sessionId === null) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['sessionId'], message: `${evidence.origin} requires session attribution` });
    }
    const credentialOrigin = evidence.origin === 'API_CREDENTIAL' || evidence.origin === 'SERVICE';
    if (credentialOrigin && evidence.credentialId === null) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['credentialId'],
        message: `${evidence.origin} requires credential attribution`,
      });
    }
  });
export type AuthorityEvidence = z.infer<typeof authorityEvidenceSchema>;

export const correctionLinkSchema = z.discriminatedUnion('valueImpact', [
  z.object({
    correctionId: spineIdSchema,
    originalRecordId: spineIdSchema,
    causalPredecessorId: spineIdSchema,
    reasonCode: spineIdSchema,
    authorityRef: spineIdSchema,
    correctedAt: z.string().datetime({ offset: true }),
    valueImpact: z.literal('NONE'),
    ledgerTransactionId: z.null(),
  }),
  z.object({
    correctionId: spineIdSchema,
    originalRecordId: spineIdSchema,
    causalPredecessorId: spineIdSchema,
    reasonCode: spineIdSchema,
    authorityRef: spineIdSchema,
    correctedAt: z.string().datetime({ offset: true }),
    valueImpact: z.literal('LEDGER_POSTED'),
    ledgerTransactionId: spineIdSchema,
  }),
]);
export type CorrectionLink = z.infer<typeof correctionLinkSchema>;
