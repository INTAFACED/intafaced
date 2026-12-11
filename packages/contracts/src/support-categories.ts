import { z } from 'zod';

export const supportTicketCategorySchema = z.enum([
  'account',
  'trading',
  'deposit_withdraw',
  'phishing',
  'fraud_report',
  'other',
  'complaint',
  'bereavement',
  'scam',
]);
export type SupportTicketCategory = z.infer<typeof supportTicketCategorySchema>;

export const SUPPORT_GUIDED_CATEGORIES = ['complaint', 'bereavement', 'scam'] as const satisfies readonly SupportTicketCategory[];
export const SUPPORT_CATEGORY_GUIDED = 'support.category_guided';

export const SUPPORT_CATEGORY_UNKNOWN = 'support.category_unknown';
export const SUPPORT_FRAUD_ROUTE_UNSET = 'support.fraud_route_unset';
export const SUPPORT_FRAUD_ROUTE_MISSING = 'support.fraud_route_missing';
export const SUPPORT_FRAUD_REPORT_KEY_REQUIRED = 'support.fraud_report_key_required';

export const SUPPORT_CATEGORY_ROUTES = {
  account: 'desk',
  trading: 'desk',
  deposit_withdraw: 'desk',
  phishing: 'desk',
  fraud_report: 'compliance',
  other: 'desk',
  complaint: 'desk',
  bereavement: 'desk',
  scam: 'desk',
} as const satisfies Record<SupportTicketCategory, 'desk' | 'compliance'>;

export const supportCategoriesSchema = z.object({
  categories: z.array(
    z.object({
      id: supportTicketCategorySchema,
      routesTo: z.enum(['desk', 'compliance']),
      refusal: z.enum([SUPPORT_FRAUD_ROUTE_UNSET, SUPPORT_FRAUD_ROUTE_MISSING]).nullable(),
    }),
  ),
});
export type SupportCategories = z.infer<typeof supportCategoriesSchema>;

export const SUPPORT_MESSAGE_HEADERS_MAX = 10_000;
export const SUPPORT_HEADERS_TOO_LONG = 'support.headers_too_long';
