import { z } from 'zod';
import { iso } from './campaigns-base.js';

export const RULE_FIELDS = ['accountType', 'region', 'kycTier', 'status'] as const;
export type RuleField = (typeof RULE_FIELDS)[number];
const RULE_KYC_TIERS = ['none', 'basic', 'full', 'institutional'] as const;

export const ruleConditionSchema = z.discriminatedUnion('field', [
  z.object({ kind: z.literal('condition'), field: z.literal('accountType'), is: z.enum(['individual', 'business']) }).strict(),
  z
    .object({
      kind: z.literal('condition'),
      field: z.literal('region'),
      test: z.enum(['in', 'not_in']),
      regions: z
        .array(z.string().regex(/^[A-Z]{2}$/))
        .min(1)
        .max(300),
    })
    .strict(),
  z.object({ kind: z.literal('condition'), field: z.literal('kycTier'), atLeast: z.enum(RULE_KYC_TIERS) }).strict(),
  z.object({ kind: z.literal('condition'), field: z.literal('status'), is: z.enum(['active', 'frozen', 'closed']) }).strict(),
]);
export type RuleCondition = z.infer<typeof ruleConditionSchema>;

export type RuleGroup = { kind: 'group'; op: 'and' | 'or'; parts: RuleNode[] };
export type RuleNode = RuleGroup | RuleCondition;
export const ruleNodeSchema: z.ZodType<RuleNode> = z.lazy(() =>
  z.union([
    z.object({ kind: z.literal('group'), op: z.enum(['and', 'or']), parts: z.array(ruleNodeSchema).max(50) }).strict(),
    ruleConditionSchema,
  ]),
);
export const ruleGroupSchema = z
  .object({ kind: z.literal('group'), op: z.enum(['and', 'or']), parts: z.array(ruleNodeSchema).max(50) })
  .strict();

export const campaignRuleSchema = z
  .object({ name: z.string().trim().min(1).max(120), revision: z.number().int().positive(), tree: ruleGroupSchema })
  .strict();
export type CampaignRule = z.infer<typeof campaignRuleSchema>;

export const ruleLibraryEntrySchema = z.object({
  name: z.string(),
  revision: z.number().int().positive(),
  tree: ruleGroupSchema,
  createdBy: z.string(),
  createdAt: iso,
});
export type RuleLibraryEntry = z.infer<typeof ruleLibraryEntrySchema>;

export const ruleLibrarySaveInputSchema = z.object({ name: z.string().trim().min(1).max(120), tree: ruleGroupSchema }).strict();
export type RuleLibrarySaveInput = z.infer<typeof ruleLibrarySaveInputSchema>;

export const RULE_FIXTURES = [
  {
    id: 'test-business-kp',
    label: 'TEST business account, region KP, not verified',
    account: { accountType: 'business', region: 'KP', kycTier: 'none', status: 'active' },
  },
  {
    id: 'test-individual-de',
    label: 'TEST individual account, region DE, basic verification',
    account: { accountType: 'individual', region: 'DE', kycTier: 'basic', status: 'active' },
  },
  {
    id: 'test-individual-fr-frozen',
    label: 'TEST individual account, region FR, full verification, frozen',
    account: { accountType: 'individual', region: 'FR', kycTier: 'full', status: 'frozen' },
  },
  {
    id: 'test-individual-none',
    label: 'TEST individual account, no region recorded, full verification',
    account: { accountType: 'individual', region: null, kycTier: 'full', status: 'active' },
  },
] as const;
export type RuleFixtureId = (typeof RULE_FIXTURES)[number]['id'];

export const ruleTestInputSchema = z
  .object({ tree: ruleGroupSchema, fixture: z.enum(RULE_FIXTURES.map((f) => f.id) as [RuleFixtureId, ...RuleFixtureId[]]) })
  .strict();
export type RuleTestInput = z.infer<typeof ruleTestInputSchema>;

export const ruleTestResultSchema = z.object({
  fixture: z.string(),
  passes: z.boolean(),
  failing: z.array(z.object({ path: z.string(), condition: ruleConditionSchema })),
});
export type RuleTestResult = z.infer<typeof ruleTestResultSchema>;

export const participationRulesSchema = z.object({
  exclusions: z.array(z.enum(['business', 'institution', 'market_maker', 'staff'])).max(4),
  regionScope: z.enum(['platform', 'listed']),
  restrictedRegions: z
    .array(z.string().regex(/^[A-Z]{2}$/))
    .max(300)
    .nullable()
    .default(null),
  rule: campaignRuleSchema.nullish(),
});
export type ParticipationRules = z.infer<typeof participationRulesSchema>;
