import { z } from 'zod';
import { PRODUCT_IMAGE_TYPES } from './merchant-catalog.js';

export const CHECKOUT_LOGO_TYPES = PRODUCT_IMAGE_TYPES;
export const checkoutLogoTypeSchema = z.enum(CHECKOUT_LOGO_TYPES);

export const CHECKOUT_DEFAULT_BRAND_COLOR = '#1a5fd0';

export function checkoutButtonTextColor(color: string): '#101820' | '#ffffff' {
  const channel = (at: number) => {
    const v = parseInt(color.slice(at, at + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5) > 0.198 ? '#101820' : '#ffffff';
}

export const checkoutBrandColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, 'a colour like #1a5fd0')
  .transform((value) => value.toLowerCase());

export const CHECKOUT_LOGO_MAX_BYTES_CEILING = 200_000;

export const checkoutLogoRulesSchema = z
  .object({
    logoMaxBytes: z.number().int().positive().max(CHECKOUT_LOGO_MAX_BYTES_CEILING).nullable(),
    logoTypes: z.array(checkoutLogoTypeSchema),
  })
  .strict();
export type CheckoutLogoRules = z.infer<typeof checkoutLogoRulesSchema>;

export const checkoutLogoSchema = z
  .object({
    contentType: checkoutLogoTypeSchema,
    byteSize: z.number().int().positive(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    dataBase64: z.string().min(1),
  })
  .strict();
export type CheckoutLogo = z.infer<typeof checkoutLogoSchema>;

export const checkoutBrandingLookSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('default') }).strict(),
  z
    .object({
      status: z.literal('saved'),
      brandColor: z.string().regex(/^#[0-9a-f]{6}$/),
      logo: checkoutLogoSchema.nullable(),
      version: z.number().int().positive(),
      updatedAt: z.string().datetime({ offset: true }),
    })
    .strict(),
]);
export type CheckoutBrandingLook = z.infer<typeof checkoutBrandingLookSchema>;

export const checkoutBrandingSchema = z
  .object({
    rules: checkoutLogoRulesSchema,
    look: checkoutBrandingLookSchema,
  })
  .strict();
export type CheckoutBranding = z.infer<typeof checkoutBrandingSchema>;

export const checkoutBrandingGetInputSchema = z.object({}).strict();

export const checkoutBrandingSaveInputSchema = z
  .object({
    requestId: z.string().guid(),
    expectedVersion: z.number().int().min(0),
    brandColor: checkoutBrandColorSchema,
    logo: z
      .object({
        contentType: z.string().trim().min(1).max(100),
        dataBase64: z.string().min(1).max(266_668),
      })
      .strict()
      .nullable()
      .optional(),
  })
  .strict();
export type CheckoutBrandingSaveInput = z.infer<typeof checkoutBrandingSaveInputSchema>;

export const checkoutBrandingSavedSchema = z
  .object({
    branding: checkoutBrandingSchema,
    replayed: z.boolean(),
  })
  .strict();
