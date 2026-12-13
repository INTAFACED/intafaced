import { z } from 'zod';
import { linkSchema } from '../../schemas';
import {
  evidenceFileSchema,
  invoiceStatuses,
  invoiceLineSchema,
  invoiceSchema,
  invoiceLinkSchema,
  invoiceSentSchema,
} from '@intafaced/contracts/pay-merchant-ops-procedures';
import {
  paymentRefundRowSchema,
  activityItemSchema,
  ownTierSchema,
  customerSeriesSchema,
  checkoutSettingsSchema,
} from '@intafaced/contracts/customer-pay-portal-payments-schemas';

export type InvoiceStatus = (typeof invoiceStatuses)[number];
export const invoiceDisplayStatuses = ['draft', 'sent', 'overdue', 'paid', 'void'] as const;
export type InvoiceDisplayStatus = (typeof invoiceDisplayStatuses)[number];

export type InvoiceLine = z.infer<typeof invoiceLineSchema>;

export type Invoice = z.infer<typeof invoiceSchema>;

export type InvoiceLink = z.infer<typeof invoiceLinkSchema>;

export type InvoiceSent = z.infer<typeof invoiceSentSchema>;

export type PaymentRefundRow = z.infer<typeof paymentRefundRowSchema>;

export type ActivityItem = z.infer<typeof activityItemSchema>;

export type OwnTier = z.infer<typeof ownTierSchema>;

export type EvidenceFile = z.infer<typeof evidenceFileSchema>;

export type CustomerSeries = z.infer<typeof customerSeriesSchema>;

export const linkRowSchema = linkSchema.extend({
  token: z.string().min(1).nullish(),
  checkoutUrl: z.string().max(2048).nullish(),
  priceId: z.string().nullish(),
  inactiveMessage: z.string().max(500).nullish(),
  confirmationMessage: z.string().max(500).nullish(),
  confirmationUrl: z.string().max(2048).nullish(),
  embedSnippet: z.string().max(4000).nullish(),
});
export type LinkRow = z.infer<typeof linkRowSchema>;

export type CheckoutSettings = z.infer<typeof checkoutSettingsSchema>;
export { invoiceSchema };
