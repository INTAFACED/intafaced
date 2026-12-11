import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';
import { saleChannelSchema } from './merchant-stores.js';

export const PRODUCT_TYPES = ['physical', 'digital', 'service', 'event'] as const;
export const productTypeSchema = z.enum(PRODUCT_TYPES);
export type ProductType = z.infer<typeof productTypeSchema>;

export const CATALOG_MODES = ['live', 'test'] as const;
export const catalogModeSchema = z.enum(CATALOG_MODES);

export const productKeySchema = z
  .string()
  .trim()
  .regex(/^[a-z0-9][a-z0-9_-]{2,63}$/, '3 to 64 lowercase letters, digits, - or _');

export const statementDescriptorSchema = z
  .string()
  .trim()
  .min(5)
  .max(22)
  .regex(/[A-Za-z]/, 'at least one letter')
  .regex(/^[^<>\\'"*]*$/, 'none of < > \\ \' " *');

const text = (max: number) => z.string().trim().min(1).max(max);
const iso = z.string().datetime({ offset: true });

export const productEventSchema = z
  .object({
    startsAt: iso,
    location: text(200),
  })
  .strict();

export const productSchema = z
  .object({
    id: z.string().guid(),
    productKey: z.string(),
    mode: catalogModeSchema,
    name: z.string(),
    type: productTypeSchema,
    unitLabel: z.string().nullable(),
    statementDescriptor: z.string().nullable(),
    event: productEventSchema.nullable(),
    imageId: z.string().guid().nullable(),
    copiedFrom: z.string().guid().nullable(),
    status: z.enum(['active', 'archived']),
    version: z.number().int().min(1),
    createdAt: z.string(),
    createdBy: z.string(),
    updatedAt: z.string(),
  })
  .strict();
export type MerchantProduct = z.infer<typeof productSchema>;

export const productListInputSchema = z
  .object({
    mode: catalogModeSchema.optional(),
    status: z.enum(['active', 'archived']).optional(),
    limit: z.number().int().min(1).max(100).optional(),
    cursor: z.string().min(1).max(200).optional(),
  })
  .strict();

export const productListSchema = z
  .object({
    items: z.array(productSchema),
    nextCursor: z.string().nullable(),
  })
  .strict();

export const productCreateInputSchema = z
  .object({
    requestId: z.string().guid(),
    mode: catalogModeSchema.optional(),
    productKey: productKeySchema.optional(),
    name: text(250),
    type: productTypeSchema,
    unitLabel: text(40).optional(),
    statementDescriptor: statementDescriptorSchema.optional(),
    event: productEventSchema.optional(),
    imageId: z.string().guid().optional(),
  })
  .strict();
export type ProductCreateInput = z.infer<typeof productCreateInputSchema>;

export const productGetInputSchema = z.object({ productId: z.string().min(1).max(200) }).strict();

export const PRODUCT_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export const productImageTypeSchema = z.enum(PRODUCT_IMAGE_TYPES);

export const productImageRulesSchema = z
  .object({
    maxBytes: z.number().int().positive().nullable(),
    types: z.array(productImageTypeSchema),
  })
  .strict();
export type ProductImageRules = z.infer<typeof productImageRulesSchema>;

export const productImageUploadInputSchema = z
  .object({
    requestId: z.string().guid(),
    contentType: z.string().trim().min(1).max(100),
    dataBase64: z.string().min(1).max(933_336),
  })
  .strict();

export const productImageSchema = z
  .object({
    imageId: z.string().guid(),
    contentType: productImageTypeSchema,
    byteSize: z.number().int().positive(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();

export const productImageFileSchema = productImageSchema.extend({ dataBase64: z.string() }).strict();

export const productImageGetInputSchema = z.object({ imageId: z.string().guid() }).strict();

export const PRICE_BILLINGS = ['one_time', 'monthly'] as const;
export const priceBillingSchema = z.enum(PRICE_BILLINGS);
export type PriceBilling = z.infer<typeof priceBillingSchema>;

export const PRICE_KINDS = ['fixed', 'customer_chosen'] as const;
export const priceKindSchema = z.enum(PRICE_KINDS);

export const priceAmountSchema = z
  .string()
  .trim()
  .regex(/^(?:0|[1-9][0-9]{0,19})(?:\.[0-9]{1,18})?$/, 'a decimal amount, for example 20 or 19.99');

export const priceAssetSchema = z
  .string()
  .trim()
  .regex(/^[A-Z0-9]{1,16}$/, '1 to 16 upper-case letters or digits');

export const priceSchema = z
  .object({
    id: z.string().guid(),
    productId: z.string().guid(),
    billing: priceBillingSchema,
    kind: priceKindSchema,
    assetId: assetIdSchema,
    amount: z.string().nullable(),
    minAmount: z.string().nullable(),
    maxAmount: z.string().nullable(),
    isDefault: z.boolean(),
    status: z.enum(['active', 'archived']),
    replacesId: z.string().guid().nullable(),
    createdAt: z.string(),
    createdBy: z.string(),
  })
  .strict();
export type MerchantPrice = z.infer<typeof priceSchema>;

export const priceListInputSchema = z
  .object({
    productId: z.string().min(1).max(200),
    limit: z.number().int().min(1).max(100).optional(),
    cursor: z.string().min(1).max(200).optional(),
  })
  .strict();

export const priceListSchema = z
  .object({
    items: z.array(priceSchema),
    nextCursor: z.string().nullable(),
  })
  .strict();

export const priceCreateInputSchema = z
  .object({
    requestId: z.string().guid(),
    productId: z.string().guid(),
    billing: priceBillingSchema,
    kind: priceKindSchema,
    assetId: priceAssetSchema,
    amount: priceAmountSchema.optional(),
    minAmount: priceAmountSchema.optional(),
    maxAmount: priceAmountSchema.optional(),
  })
  .strict();
export type PriceCreateInput = z.infer<typeof priceCreateInputSchema>;

export const priceSetDefaultInputSchema = z.object({ productId: z.string().guid(), priceId: z.string().guid() }).strict();

export const priceQuoteInputSchema = z
  .object({
    priceId: z.string().guid(),
    amount: priceAmountSchema.optional(),
    storeId: z.string().guid().optional(),
    channel: saleChannelSchema.optional(),
  })
  .strict()
  .refine((v) => (v.storeId === undefined) === (v.channel === undefined), {
    message: 'a store and a channel go together',
    path: ['channel'],
  });

export const priceQuoteSchema = z
  .object({
    priceId: z.string().guid(),
    assetId: assetIdSchema,
    amount: z.string(),
    billing: priceBillingSchema,
  })
  .strict();
export type PriceQuote = z.infer<typeof priceQuoteSchema>;

export const productIdInputSchema = z.object({ productId: z.string().guid() }).strict();

export const productDeletedSchema = z.object({ productId: z.string().guid(), deleted: z.literal(true) }).strict();

export const priceReplaceInputSchema = z.object({ ...priceCreateInputSchema.shape, priceId: z.string().guid() }).strict();
export type PriceReplaceInput = z.infer<typeof priceReplaceInputSchema>;

export const priceReplaceSchema = z
  .object({
    price: priceSchema,
    replaced: priceSchema,
    replayed: z.boolean(),
  })
  .strict();

export const priceIdInputSchema = z.object({ priceId: z.string().guid() }).strict();

export const priceUsageSchema = z
  .object({
    priceId: z.string().guid(),
    openSubscriptions: z.number().int().nonnegative(),
  })
  .strict();

export const pricedProductSchema = z
  .object({
    price: priceSchema,
    product: z
      .object({
        id: z.string().guid(),
        productKey: z.string(),
        name: z.string(),
        status: z.enum(['active', 'archived']),
      })
      .strict(),
  })
  .strict();
export type PricedProduct = z.infer<typeof pricedProductSchema>;

export const priceChoicesInputSchema = z
  .object({
    billing: priceBillingSchema.optional(),
    kind: priceKindSchema.optional(),
    assetId: priceAssetSchema.optional(),
    amount: priceAmountSchema.optional(),
    limit: z.number().int().min(1).max(100).optional(),
    cursor: z.string().min(1).max(200).optional(),
  })
  .strict();

export const priceChoicesSchema = z
  .object({
    items: z.array(pricedProductSchema),
    nextCursor: z.string().nullable(),
  })
  .strict();

export const PRODUCT_IMPORT_COLUMNS = [
  'name',
  'type',
  'product_id',
  'unit_label',
  'statement_descriptor',
  'event_starts_at',
  'event_location',
] as const;
export const productImportColumnSchema = z.enum(PRODUCT_IMPORT_COLUMNS);
export type ProductImportColumn = z.infer<typeof productImportColumnSchema>;

export const PRODUCT_IMPORT_MAX_ROWS = 500;
export const PRODUCT_IMPORT_MAX_CHARS = 150_000;
export const PRODUCT_IMPORT_MAX_PROBLEMS = 100;

export const PRODUCT_IMPORT_PROBLEMS = [
  'column_unknown',
  'column_repeated',
  'column_missing',
  'row_width',
  'quote_unclosed',
  'value_required',
  'value_invalid',
  'value_too_long',
  'id_taken',
  'id_repeated',
  'event_details_required',
  'event_details_not_event',
] as const;
export const productImportProblemKindSchema = z.enum(PRODUCT_IMPORT_PROBLEMS);

export const productImportInputSchema = z
  .object({
    csv: z.string().min(1).max(PRODUCT_IMPORT_MAX_CHARS),
    commit: z.boolean(),
    mode: catalogModeSchema.optional(),
  })
  .strict();

export const productImportProblemSchema = z
  .object({
    line: z.number().int().min(1),
    column: z.string().nullable(),
    problem: productImportProblemKindSchema,
  })
  .strict();
export type ProductImportProblem = z.infer<typeof productImportProblemSchema>;

export const productImportSchema = z
  .object({
    fileSha256: z.string().regex(/^[0-9a-f]{64}$/),
    rows: z.number().int().nonnegative(),
    problems: z.array(productImportProblemSchema).max(PRODUCT_IMPORT_MAX_PROBLEMS),
    problemCount: z.number().int().nonnegative(),
    imported: z.boolean(),
    replayed: z.boolean(),
    importedAt: z.string().nullable(),
    products: z.array(productSchema),
  })
  .strict();
export type ProductImport = z.infer<typeof productImportSchema>;

export const catalogCopyInputSchema = z
  .object({ from: catalogModeSchema, to: catalogModeSchema })
  .strict()
  .refine((v) => v.from !== v.to, { message: 'from and to must differ', path: ['to'] });

export const CATALOG_COPY_MAX_PRODUCTS = 500;
export const CATALOG_COPY_MAX_READ = 5000;

export const CATALOG_COPY_SKIPS = [
  'copied_before',
  'id_taken',
  'archived',
] as const;

export const catalogCopySchema = z
  .object({
    from: catalogModeSchema,
    to: catalogModeSchema,
    created: z.array(
      z
        .object({
          sourceId: z.string().guid(),
          productId: z.string().guid(),
          productKey: z.string(),
          name: z.string(),
          prices: z.number().int().nonnegative(),
        })
        .strict(),
    ),
    skipped: z.array(
      z
        .object({
          sourceId: z.string().guid(),
          productKey: z.string(),
          name: z.string(),
          reason: z.enum(CATALOG_COPY_SKIPS),
          productId: z.string().guid().nullable(),
        })
        .strict(),
    ),
  })
  .strict();
export type CatalogCopy = z.infer<typeof catalogCopySchema>;
