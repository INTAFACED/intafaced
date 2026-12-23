import { z } from 'zod';

export const SALE_CHANNELS = ['online', 'in_person', 'invoice'] as const;
export const saleChannelSchema = z.enum(SALE_CHANNELS);
export type SaleChannel = z.infer<typeof saleChannelSchema>;

function isTimeZone(value: string): boolean {
  if (!/^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/.test(value)) return false;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const text = (max: number) => z.string().trim().min(1).max(max);

export const storeTimezoneSchema = z
  .string()
  .trim()
  .refine(isTimeZone, { message: 'an IANA time zone, such as Europe/Berlin' })
  .transform((zone) => new Intl.DateTimeFormat('en-GB', { timeZone: zone }).resolvedOptions().timeZone);

export const storeSchema = z
  .object({
    id: z.string().guid(),
    name: z.string(),
    address: z.string().nullable(),
    timezone: z.string(),
    status: z.enum(['active', 'archived']),
    version: z.number().int(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .strict();
export type MerchantStore = z.infer<typeof storeSchema>;

export const storeListInputSchema = z
  .object({
    status: z.enum(['active', 'archived']).optional(),
    limit: z.number().int().min(1).max(100).optional(),
    cursor: z.string().min(1).max(200).optional(),
  })
  .strict();

export const storeListSchema = z.object({ items: z.array(storeSchema), nextCursor: z.string().nullable() }).strict();

export const storeCreateInputSchema = z
  .object({
    requestId: z.string().guid(),
    name: text(80),
    address: text(300).optional(),
    timezone: storeTimezoneSchema,
  })
  .strict();
export type StoreCreateInput = z.infer<typeof storeCreateInputSchema>;

export const storeIdInputSchema = z.object({ storeId: z.string().guid() }).strict();

export const productAvailabilitySchema = z
  .object({
    productId: z.string().guid(),
    stores: z.array(
      z
        .object({
          storeId: z.string().guid(),
          name: z.string(),
          status: z.enum(['active', 'archived']),
          channels: z.object({ online: z.boolean(), in_person: z.boolean(), invoice: z.boolean() }).strict(),
        })
        .strict(),
    ),
  })
  .strict();
export type ProductAvailability = z.infer<typeof productAvailabilitySchema>;

export const productAvailabilitySetInputSchema = z
  .object({
    productId: z.string().guid(),
    storeId: z.string().guid(),
    channel: saleChannelSchema,
    sold: z.boolean(),
  })
  .strict();
