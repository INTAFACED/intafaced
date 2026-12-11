import { z } from 'zod';

export const KYB_ENTITY_TYPES = [
  'private_company',
  'listed_company',
  'financial_institution',
  'fund',
  'trust',
  'non_profit',
  'government_owned',
  'family_office',
  'partnership',
  'sole_proprietorship',
] as const;

export const kybEntityTypeSchema = z.enum(KYB_ENTITY_TYPES);
export type KybEntityType = z.infer<typeof kybEntityTypeSchema>;

export const kybRequirementKeySchema = z.string().regex(/^[a-z][a-z0-9_]{1,63}$/);

export const kybCountrySchema = z.string().regex(/^[A-Z]{2}$/);

export const kybEntityTypeRequirementsSchema = z
  .object({
    entityType: kybEntityTypeSchema,
    documentKeys: z.array(kybRequirementKeySchema),
    peopleRoles: z.array(kybRequirementKeySchema),
    questionnaireKeys: z.array(kybRequirementKeySchema),
    countries: z.array(kybCountrySchema).min(1),
  })
  .strict();
export type KybEntityTypeRequirements = z.infer<typeof kybEntityTypeRequirementsSchema>;

export const kybEntityTypesViewSchema = z.object({ entityTypes: z.array(kybEntityTypeRequirementsSchema) }).strict();
export type KybEntityTypesView = z.infer<typeof kybEntityTypesViewSchema>;

export const kybRequirementsReadInputSchema = z
  .object({
    entityType: kybEntityTypeSchema,
    country: z
      .string()
      .trim()
      .regex(/^[A-Za-z]{2}$/)
      .transform((c) => c.toUpperCase()),
  })
  .strict();

export const kybRequirementsViewSchema = kybEntityTypeRequirementsSchema
  .omit({ countries: true })
  .extend({ country: kybCountrySchema })
  .strict();
export type KybRequirementsView = z.infer<typeof kybRequirementsViewSchema>;
