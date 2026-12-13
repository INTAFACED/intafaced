import type { z } from 'zod';
import type { SupportKbArticle, SupportTicket, supportMyTicketPropertiesSchema } from '@intafaced/contracts/support';
import { SUPPORT_GUIDED_CATEGORIES, supportTicketCategorySchema } from '@intafaced/contracts/support-categories';

export type Ticket = SupportTicket;
export type KbArticle = SupportKbArticle;

export const CATEGORY_VALUES = supportTicketCategorySchema.options.filter(
  (value) => !(SUPPORT_GUIDED_CATEGORIES as readonly string[]).includes(value),
);

export type MyTicketProperties = z.infer<typeof supportMyTicketPropertiesSchema>;
