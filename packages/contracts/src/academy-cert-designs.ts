import { z } from 'zod';
import { academyCertIdSchema } from './academy-certificates.js';

const isoInstant = z.string().datetime({ offset: true });

export const ACADEMY_CERT_DESIGN_SIZES = ['a4', 'letter'] as const;
export type AcademyCertDesignSize = (typeof ACADEMY_CERT_DESIGN_SIZES)[number];

export const academyCertSignatorySchema = z
  .object({ name: z.string().trim().min(1).max(120), role: z.string().trim().min(1).max(120) })
  .strict();
export type AcademyCertSignatory = z.infer<typeof academyCertSignatorySchema>;

export const academyCertDesignContentSchema = z.object({
  title: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(2000),
  signatories: z.array(academyCertSignatorySchema).max(4),
  disclaimer: z.string().trim().max(2000).nullable(),
  language: z.string().regex(/^[a-z]{2,3}(-[A-Z]{2})?$/),
  size: z.enum(ACADEMY_CERT_DESIGN_SIZES),
  effortHours: z
    .string()
    .regex(/^\d{1,4}(\.\d{1,2})?$/)
    .nullable(),
});
export type AcademyCertDesignContent = z.infer<typeof academyCertDesignContentSchema>;

export const academyCertDesignRevisionSchema = academyCertDesignContentSchema.extend({
  revision: z.number().int().positive(),
  savedBy: z.string().guid(),
  savedAt: isoInstant,
  reason: z.string(),
});
export type AcademyCertDesignRevision = z.infer<typeof academyCertDesignRevisionSchema>;

export const academyCertDesignSchema = z.object({
  certId: academyCertIdSchema,
  title: z.string(),
  design: z
    .object({
      current: academyCertDesignRevisionSchema,
      activeRevision: z.number().int().positive().nullable(),
      activatedAt: isoInstant.nullable(),
      activatedBy: z.string().guid().nullable(),
    })
    .nullable(),
  issuedByRevision: z.array(z.object({ revision: z.number().int().positive().nullable(), count: z.number().int().min(0) })),
});
export type AcademyCertDesign = z.infer<typeof academyCertDesignSchema>;

export const academyCertDesignsSchema = z.object({ items: z.array(academyCertDesignSchema) });
export type AcademyCertDesigns = z.infer<typeof academyCertDesignsSchema>;

export const academyCertDesignInputSchema = z.object({ certId: academyCertIdSchema }).strict();

export const academySaveCertDesignInputSchema = academyCertDesignContentSchema
  .extend({
    certId: academyCertIdSchema,
    revision: z.number().int().min(0),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();
export type AcademySaveCertDesignInput = z.infer<typeof academySaveCertDesignInputSchema>;

export const academySaveCertDesignResultSchema = z.object({
  design: academyCertDesignSchema,
  warning: z.object({ issuedKeepingEarlier: z.number().int().positive(), activeRevision: z.number().int().positive() }).nullable(),
});
export type AcademySaveCertDesignResult = z.infer<typeof academySaveCertDesignResultSchema>;

export const academyActivateCertDesignInputSchema = z
  .object({ certId: academyCertIdSchema, revision: z.number().int().positive(), reason: z.string().trim().min(1).max(500) })
  .strict();
export type AcademyActivateCertDesignInput = z.infer<typeof academyActivateCertDesignInputSchema>;

export const academyDeactivateCertDesignInputSchema = z
  .object({ certId: academyCertIdSchema, reason: z.string().trim().min(1).max(500) })
  .strict();

export const academyIssuedCertDesignSchema = academyCertDesignContentSchema.extend({ revision: z.number().int().positive() });
export type AcademyIssuedCertDesign = z.infer<typeof academyIssuedCertDesignSchema>;

export const academyIssuedCertSchema = z.object({
  publicId: z.string().regex(/^[0-9a-f]{32}$/),
  accountId: z.string().guid(),
  certId: z.string(),
  status: z.enum(['valid', 'revoked']),
  grantedAt: isoInstant,
  designRevision: z.number().int().positive().nullable(),
  exceptionReason: z.string().nullable(),
});
export type AcademyIssuedCert = z.infer<typeof academyIssuedCertSchema>;

export const academyIssuedCertCountSchema = z.object({
  certId: z.string(),
  valid: z.number().int().min(0),
  revoked: z.number().int().min(0),
});

export const academyIssuedCertsInputSchema = z
  .object({ certificate: academyCertIdSchema.nullish(), limit: z.number().int().positive().nullish() })
  .strict();
export const academyIssuedCertsSchema = z.object({
  counts: z.array(academyIssuedCertCountSchema),
  total: z.number().int().min(0),
  items: z.array(academyIssuedCertSchema),
});
export type AcademyIssuedCerts = z.infer<typeof academyIssuedCertsSchema>;

export const academyCertExportSchema = z.object({
  n: z.number().int().positive(),
  madeAt: isoInstant,
  madeBy: z.string().guid(),
  rows: z.number().int().min(0),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type AcademyCertExport = z.infer<typeof academyCertExportSchema>;
export const academyCertExportsSchema = z.object({ exports: z.array(academyCertExportSchema) });
export type AcademyCertExports = z.infer<typeof academyCertExportsSchema>;

export const academyMakeCertExportInputSchema = z.object({ n: z.number().int().positive() }).strict();
export const academyCertExportFileSchema = academyCertExportSchema.extend({ csv: z.string() });
export type AcademyCertExportFile = z.infer<typeof academyCertExportFileSchema>;
