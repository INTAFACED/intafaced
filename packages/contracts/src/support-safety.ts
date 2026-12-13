import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';
import { bankTransferIdSchema } from './bank-transfer-id.js';

export const supportComplaintTopicSchema = z.enum(['account', 'cards', 'payments', 'trading', 'support', 'other']);
export type SupportComplaintTopic = z.infer<typeof supportComplaintTopicSchema>;

export const supportBereavementRelationSchema = z.enum([
  'spouse_or_partner',
  'child',
  'parent',
  'sibling',
  'executor',
  'law_firm',
  'other',
]);
export type SupportBereavementRelation = z.infer<typeof supportBereavementRelationSchema>;

const requestKey = z
  .string()
  .min(8)
  .max(120)
  .regex(/^[A-Za-z0-9._:-]+$/, 'a request key is letters, digits and . _ : -');

const calendarDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date is YYYY-MM-DD');

export const supportComplaintInputSchema = z.object({
  requestKey,
  topic: supportComplaintTopicSchema,
  details: z.string().trim().min(10).max(5000),
  outcome: z.string().trim().max(2000).optional(),
});
export type SupportComplaintInput = z.infer<typeof supportComplaintInputSchema>;

export const supportBereavementInputSchema = z.object({
  requestKey,
  deceasedName: z.string().trim().min(2).max(200),
  deceasedContact: z.string().trim().max(200).optional(),
  dateOfDeath: calendarDate,
  relation: supportBereavementRelationSchema,
  reporterName: z.string().trim().min(2).max(200),
  reporterContact: z.string().trim().min(3).max(200),
  details: z.string().trim().max(5000).optional(),
});
export type SupportBereavementInput = z.infer<typeof supportBereavementInputSchema>;

export const supportScamWhenSchema = z.enum(['before_sending', 'after_sending']);
export type SupportScamWhen = z.infer<typeof supportScamWhenSchema>;

export const supportScamContactSchema = z.enum([
  'phone_call',
  'text_message',
  'email',
  'social_media',
  'messaging_app',
  'in_person',
  'other',
]);
export type SupportScamContact = z.infer<typeof supportScamContactSchema>;

export const supportScamReportInputSchema = z
  .object({
    when: supportScamWhenSchema,
    amount: z
      .string()
      .trim()
      .regex(/^\d{1,18}(\.\d{1,18})?$/, 'an amount is a decimal number')
      .refine((v) => /[1-9]/.test(v), 'an amount is greater than zero'),
    assetId: assetIdSchema.trim().regex(/^[A-Z0-9]{2,16}$/),
    transferId: bankTransferIdSchema.optional(),
    contactedBy: supportScamContactSchema,
    details: z.string().trim().max(5000).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.when === 'after_sending' && !v.transferId)
      ctx.addIssue({ code: 'custom', path: ['transferId'], message: 'a report after sending money names the transfer' });
    if (v.when === 'before_sending' && v.transferId)
      ctx.addIssue({ code: 'custom', path: ['transferId'], message: 'before sending money there is no transfer to name' });
  });
export type SupportScamReportInput = z.infer<typeof supportScamReportInputSchema>;

export const supportMulePolicySchema = z.discriminatedUnion('published', [
  z.object({ published: z.literal(true), text: z.string().min(1) }),
  z.object({ published: z.literal(false) }),
]);
export type SupportMulePolicy = z.infer<typeof supportMulePolicySchema>;

export const SUPPORT_SCAM_TRANSFER_NOT_YOURS = 'support.scam_transfer_not_yours';
export const SUPPORT_SCAM_TRANSFER_UNCHECKED = 'support.scam_transfer_unchecked';

export const supportResponseDeadlineSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('set'), dueAt: z.string().datetime(), limitDays: z.number().int().positive() }),
  z.object({ status: z.literal('not_set') }),
]);
export type SupportResponseDeadline = z.infer<typeof supportResponseDeadlineSchema>;

export const supportSafetyCaseKindSchema = z.enum(['complaint', 'bereavement', 'scam']);
export type SupportSafetyCaseKind = z.infer<typeof supportSafetyCaseKindSchema>;

export const supportSafetyAcknowledgementSchema = z.object({
  id: z.string().guid(),
  kind: supportSafetyCaseKindSchema,
  ticketId: z.string().guid(),
  reference: z.string().regex(/^[A-Z]{2}-[0-9A-F]{8}$/),
  acknowledgedAt: z.string().datetime(),
  responseDeadline: supportResponseDeadlineSchema.nullable(),
  caseNote: z.string().nullable(),
});
export type SupportSafetyAcknowledgement = z.infer<typeof supportSafetyAcknowledgementSchema>;

export const supportSafetyAcknowledgementsSchema = z.object({ acknowledgements: z.array(supportSafetyAcknowledgementSchema) });
export type SupportSafetyAcknowledgements = z.infer<typeof supportSafetyAcknowledgementsSchema>;

export const SUPPORT_SAFETY_KEY_REUSED = 'support.safety_key_reused';
export const SUPPORT_BEREAVEMENT_DATE_INVALID = 'support.bereavement_date_invalid';
