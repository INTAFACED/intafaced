import { z } from 'zod';

export const BUSINESS_CATEGORY_CLASSES = ['standard', 'permissionless', 'restricted', 'prohibited'] as const;
export const businessCategoryClassSchema = z.enum(BUSINESS_CATEGORY_CLASSES);
export type BusinessCategoryClass = z.infer<typeof businessCategoryClassSchema>;

export const CATEGORY_CLASS_RAILS: Readonly<Record<'standard' | 'permissionless' | 'restricted', readonly string[] | null>> = {
  standard: null,
  permissionless: ['crypto-native'],
  restricted: ['crypto-native', 'bank-transfer-sandbox'],
};

export const businessCategoryKeySchema = z.string().regex(/^[a-z][a-z0-9-]{1,62}$/, 'lowercase letters, digits and hyphens');

const charCount = (text: string): number => [...text].length;
const words = (min: number, max: number) =>
  z
    .string()
    .trim()
    .refine((text) => charCount(text) >= min && charCount(text) <= max, `${min} to ${max} characters`);

export const reservePercentSchema = z
  .string()
  .regex(/^(?:100(?:\.0{1,2})?|[0-9]{1,2}(?:\.[0-9]{1,2})?)$/, 'a percent such as 5 or 7.5')
  .refine((text) => !/^0+(?:\.0+)?$/.test(text), 'above 0');

export const reserveTermsSchema = z
  .object({
    percent: reservePercentSchema,
    holdDays: z.number().int().min(1).max(3650),
  })
  .strict();
export type ReserveTerms = z.infer<typeof reserveTermsSchema>;

export const businessCategoryTermsSchema = z
  .object({
    key: businessCategoryKeySchema,
    label: z.string(),
    class: businessCategoryClassSchema,
    reserve: reserveTermsSchema.nullable(),
    extraDocuments: z.array(z.string()),
  })
  .strict();
export type BusinessCategoryTerms = z.infer<typeof businessCategoryTermsSchema>;

export const businessCategorySchema = businessCategoryTermsSchema
  .extend({
    version: z.number().int().min(1),
    updatedAt: z.string(),
    updatedBy: z.string(),
    approvedBy: z.string(),
  })
  .strict();
export type BusinessCategory = z.infer<typeof businessCategorySchema>;

export const categoryPolicyViewSchema = z
  .object({
    tableVersion: z.number().int().min(0),
    categories: z.array(businessCategorySchema),
  })
  .strict();
export type CategoryPolicyView = z.infer<typeof categoryPolicyViewSchema>;

const categoryChangeShape = {
  key: businessCategoryKeySchema,
  label: words(2, 120),
  class: businessCategoryClassSchema,
  reserve: reserveTermsSchema.nullable(),
  extraDocuments: z.array(words(3, 200)).max(20),
  expectedVersion: z.number().int().min(1).nullable(),
  reason: words(3, 500),
};

const restrictedOnly = (change: { class: BusinessCategoryClass; reserve: unknown; extraDocuments: unknown[] }) =>
  change.class === 'restricted' || (change.reserve === null && change.extraDocuments.length === 0);
const restrictedOnlyMessage = { message: 'Reserve terms and extra documents belong to a restricted category only', path: ['class'] };

export const categoryPolicyPreviewInputSchema = z.object(categoryChangeShape).strict().refine(restrictedOnly, restrictedOnlyMessage);
export type CategoryPolicyPreviewInput = z.infer<typeof categoryPolicyPreviewInputSchema>;

export const categoryPolicySetInputSchema = z
  .object({
    ...categoryChangeShape,
    approvalId: z.string().min(1).max(128),
    operationId: z.string().min(1).max(128),
  })
  .strict()
  .refine(restrictedOnly, restrictedOnlyMessage);
export type CategoryPolicySetInput = z.infer<typeof categoryPolicySetInputSchema>;

export const categoryPolicyPreviewSchema = z
  .object({
    needsDualControl: z.literal(true),
    reasons: z.array(z.string()),
    actionType: z.string(),
    payloadHash: z.string(),
  })
  .strict();
export type CategoryPolicyPreview = z.infer<typeof categoryPolicyPreviewSchema>;

export const categoryPolicyEventSchema = z
  .object({
    seq: z.number().int().min(1),
    key: businessCategoryKeySchema,
    actorId: z.string(),
    approverId: z.string(),
    before: businessCategoryTermsSchema.nullable(),
    after: businessCategoryTermsSchema,
    reason: z.string(),
    createdAt: z.string(),
  })
  .strict();
export type CategoryPolicyEvent = z.infer<typeof categoryPolicyEventSchema>;

export const categoryPolicyHistoryInputSchema = z
  .object({ key: businessCategoryKeySchema.optional(), limit: z.number().int().min(1).max(200).default(50) })
  .strict();

export const categoryPolicyListInputSchema = z.object({}).strict().optional();

export const merchantCategoryViewSchema = z
  .object({
    merchantId: z.string().guid(),
    policy: z.object({ tableVersion: z.number().int().min(0), categories: z.array(businessCategoryTermsSchema) }).strict(),
    chosen: z
      .object({
        category: businessCategoryTermsSchema,
        tableVersion: z.number().int().min(1),
        chosenAt: z.string(),
      })
      .strict()
      .nullable(),
    locked: z.boolean(),
  })
  .strict();
export type MerchantCategoryView = z.infer<typeof merchantCategoryViewSchema>;

export const merchantCategoryGetInputSchema = z.object({ merchantId: z.string().guid() }).strict();

export const merchantCategoryChooseInputSchema = z
  .object({
    merchantId: z.string().guid(),
    categoryKey: businessCategoryKeySchema,
    expectedTableVersion: z.number().int().min(1),
  })
  .strict();
export type MerchantCategoryChooseInput = z.infer<typeof merchantCategoryChooseInputSchema>;
