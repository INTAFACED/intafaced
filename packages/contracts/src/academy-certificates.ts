import { z } from 'zod';

export const ACADEMY_CERT_ISSUE_MODES = ['manual', 'automatic', 'delayed'] as const;
export type AcademyCertIssueMode = (typeof ACADEMY_CERT_ISSUE_MODES)[number];
export const ACADEMY_CERT_DELAY_MAX_MINUTES = 525_600;

export const academyCertIdSchema = z.string().min(1).max(64);

export const academySetCertIssueRuleInputSchema = z
  .object({
    certId: academyCertIdSchema,
    mode: z.enum(ACADEMY_CERT_ISSUE_MODES),
    delayMinutes: z.number().int().min(1).max(ACADEMY_CERT_DELAY_MAX_MINUTES).nullable(),
    reason: z.string().trim().min(1).max(500),
  })
  .strict()
  .refine((rule) => rule.mode === 'delayed' || rule.delayMinutes === null, {
    message: 'only a delayed rule has a delay',
    path: ['delayMinutes'],
  });
export type AcademySetCertIssueRuleInput = z.infer<typeof academySetCertIssueRuleInputSchema>;

export const academyCertIssueRuleSchema = z.object({
  certId: academyCertIdSchema,
  mode: z.enum(ACADEMY_CERT_ISSUE_MODES),
  delayMinutes: z.number().int().positive().nullable(),
  revision: z.number().int().positive(),
  updatedAt: z.string().datetime({ offset: true }),
});
export type AcademyCertIssueRule = z.infer<typeof academyCertIssueRuleSchema>;

export const academyCertIssueSchema = z.object({
  mode: z.enum(ACADEMY_CERT_ISSUE_MODES),
  delayMinutes: z.number().int().positive().nullable(),
  issuesAt: z.iso.datetime({ offset: true }).nullable(),
});
export type AcademyCertIssue = z.infer<typeof academyCertIssueSchema>;

export const academyRevokeCertInputSchema = z
  .object({
    publicId: z.string().regex(/^[0-9a-f]{32}$/),
    reason: z.string().trim().min(1).max(500),
    approvalId: z.string().max(128).nullish(),
    operationId: z.string().max(128).nullish(),
  })
  .strict();
export type AcademyRevokeCertInput = z.infer<typeof academyRevokeCertInputSchema>;

export const academyCertRevocationSchema = z.object({
  publicId: z.string(),
  certId: z.string(),
  proposedBy: z.string(),
  approvedBy: z.string(),
  revokedBy: z.string(),
  reason: z.string(),
  revokedAt: z.iso.datetime({ offset: true }),
});
export type AcademyCertRevocation = z.infer<typeof academyCertRevocationSchema>;

export const academyGrantCertExceptionInputSchema = z
  .object({
    userId: z.string().guid(),
    certId: academyCertIdSchema,
    reason: z.string().trim().min(1).max(500),
    approvalId: z.string().max(128).nullish(),
    operationId: z.string().max(128).nullish(),
  })
  .strict();
export type AcademyGrantCertExceptionInput = z.infer<typeof academyGrantCertExceptionInputSchema>;

export const academyCertExceptionSchema = z.object({
  publicId: z.string(),
  userId: z.string(),
  certId: z.string(),
  proposedBy: z.string(),
  approvedBy: z.string(),
  grantedBy: z.string(),
  reason: z.string(),
  grantedAt: z.iso.datetime({ offset: true }),
});
export type AcademyCertException = z.infer<typeof academyCertExceptionSchema>;
