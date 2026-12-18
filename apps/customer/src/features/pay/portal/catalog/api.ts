import {
  type PriceCreateInput,
  type PricedProduct,
  type PriceReplaceInput,
  type ProductCreateInput,
} from '@intafaced/contracts/merchant-catalog';
import { type SaleChannel, type StoreCreateInput } from '@intafaced/contracts/merchant-stores';
import type { ApiResult } from '../../../../shared/api';
import type { PortalTools } from '../api-tools';
import './refusals';
import {
  PAY_MERCHANT_CATALOG_PRODUCTS_GET,
  PAY_MERCHANT_CATALOG_IMAGES_RULES,
  PAY_MERCHANT_CATALOG_IMAGES_GET,
  PAY_MERCHANT_CATALOG_PRICES_LIST,
  PAY_MERCHANT_CATALOG_PRICES_USAGE,
  PAY_MERCHANT_CATALOG_PRICES_GET,
  PAY_MERCHANT_CATALOG_AVAILABILITY_GET,
  PAY_MERCHANT_CATALOG_PRODUCTS_CREATE,
  PAY_MERCHANT_CATALOG_IMAGES_UPLOAD,
  PAY_MERCHANT_CATALOG_PRICES_CREATE,
  PAY_MERCHANT_CATALOG_PRICES_SET_DEFAULT,
  PAY_MERCHANT_CATALOG_PRODUCTS_ARCHIVE,
  PAY_MERCHANT_CATALOG_PRODUCTS_UNARCHIVE,
  PAY_MERCHANT_CATALOG_PRODUCTS_DELETE,
  PAY_MERCHANT_CATALOG_PRICES_REPLACE,
  PAY_MERCHANT_CATALOG_PRODUCTS_IMPORT,
  PAY_MERCHANT_CATALOG_COPY,
  PAY_MERCHANT_CATALOG_AVAILABILITY_SET,
  PAY_MERCHANT_CATALOG_PRICES_QUOTE,
  PAY_MERCHANT_CATALOG_PRICES_CHOICES,
  PAY_MERCHANT_CATALOG_PRODUCTS_LIST,
} from '@intafaced/contracts/pay-merchant-catalog-procedures';
import {
  PAY_MERCHANT_STORES_ARCHIVE,
  PAY_MERCHANT_STORES_REOPEN,
  PAY_MERCHANT_STORES_LIST,
  PAY_MERCHANT_STORES_CREATE,
} from '@intafaced/contracts/pay-merchant-stores-procedures';
import { type ProcedureOutput } from '@intafaced/contracts/procedure';

type CatalogMode = 'live' | 'test';
type ListedStatus = 'active' | 'archived';

const LINK_PRICE_PAGES = 10;

export const catalogApi = ({ queryRecord, listRecord, mutateRecord }: PortalTools) => ({
  products: (status: ListedStatus | undefined, cursor: string | undefined, signal?: AbortSignal, mode: CatalogMode = 'live') =>
    listRecord(
      PAY_MERCHANT_CATALOG_PRODUCTS_LIST,
      { ...(mode === 'test' ? { mode } : {}), ...(status ? { status } : {}), ...(cursor ? { cursor } : {}) },
      signal,
    ),
  product: (productId: string, signal?: AbortSignal) => queryRecord(PAY_MERCHANT_CATALOG_PRODUCTS_GET, { productId }, signal),
  createProduct: (input: ProductCreateInput) => mutateRecord(PAY_MERCHANT_CATALOG_PRODUCTS_CREATE, input),
  productImageRules: (signal?: AbortSignal) => queryRecord(PAY_MERCHANT_CATALOG_IMAGES_RULES, {}, signal),
  uploadProductImage: (input: { requestId: string; contentType: string; dataBase64: string }) =>
    mutateRecord(PAY_MERCHANT_CATALOG_IMAGES_UPLOAD, input),
  productImage: (imageId: string, signal?: AbortSignal) => queryRecord(PAY_MERCHANT_CATALOG_IMAGES_GET, { imageId }, signal),
  prices: (productId: string, cursor: string | undefined, signal?: AbortSignal) =>
    listRecord(PAY_MERCHANT_CATALOG_PRICES_LIST, { productId, ...(cursor ? { cursor } : {}) }, signal),
  createPrice: (input: PriceCreateInput) => mutateRecord(PAY_MERCHANT_CATALOG_PRICES_CREATE, input),
  setDefaultPrice: (input: { productId: string; priceId: string }) => mutateRecord(PAY_MERCHANT_CATALOG_PRICES_SET_DEFAULT, input),
  quotePrice: (input: { priceId: string; amount?: string; storeId?: string; channel?: SaleChannel }, signal?: AbortSignal) =>
    queryRecord(PAY_MERCHANT_CATALOG_PRICES_QUOTE, input, signal),
  archiveProduct: (productId: string) => mutateRecord(PAY_MERCHANT_CATALOG_PRODUCTS_ARCHIVE, { productId }),
  unarchiveProduct: (productId: string) => mutateRecord(PAY_MERCHANT_CATALOG_PRODUCTS_UNARCHIVE, { productId }),
  deleteProduct: (productId: string) => mutateRecord(PAY_MERCHANT_CATALOG_PRODUCTS_DELETE, { productId }),
  replacePrice: (input: PriceReplaceInput) => mutateRecord(PAY_MERCHANT_CATALOG_PRICES_REPLACE, input),
  priceUsage: (priceId: string, signal?: AbortSignal) => queryRecord(PAY_MERCHANT_CATALOG_PRICES_USAGE, { priceId }, signal),
  pricedProduct: (priceId: string, signal?: AbortSignal) => queryRecord(PAY_MERCHANT_CATALOG_PRICES_GET, { priceId }, signal),
  importProducts: (input: { csv: string; commit: boolean; mode?: CatalogMode }) =>
    mutateRecord(PAY_MERCHANT_CATALOG_PRODUCTS_IMPORT, input),
  copyCatalog: (from: CatalogMode, to: CatalogMode) => mutateRecord(PAY_MERCHANT_CATALOG_COPY, { from, to }),
  monthlyPriceChoices: (assetId: string, amount: string, signal?: AbortSignal) =>
    queryRecord(PAY_MERCHANT_CATALOG_PRICES_CHOICES, { billing: 'monthly', kind: 'fixed', assetId, amount, limit: 100 }, signal),
  async linkPriceChoices(signal?: AbortSignal) {
    const items: PricedProduct[] = [];
    let cursor: string | null = null;
    for (let read = 0; read < LINK_PRICE_PAGES; read += 1) {
      const page: ApiResult<ProcedureOutput<typeof PAY_MERCHANT_CATALOG_PRICES_CHOICES>> = await queryRecord(
        PAY_MERCHANT_CATALOG_PRICES_CHOICES,
        { billing: 'one_time' as const, kind: 'fixed' as const, limit: 100, ...(cursor ? { cursor } : {}) },
        signal,
      );
      if (!page.ok) return page;
      items.push(...page.data.items);
      cursor = page.data.nextCursor;
      if (!cursor) return { ok: true as const, data: { items, more: false } };
    }
    return { ok: true as const, data: { items, more: true } };
  },
  stores: (status: ListedStatus | undefined, cursor: string | undefined, signal?: AbortSignal) =>
    listRecord(PAY_MERCHANT_STORES_LIST, { ...(status ? { status } : {}), ...(cursor ? { cursor } : {}) }, signal),
  createStore: (input: StoreCreateInput) => mutateRecord(PAY_MERCHANT_STORES_CREATE, input),
  archiveStore: (storeId: string) => mutateRecord(PAY_MERCHANT_STORES_ARCHIVE, { storeId }),
  reopenStore: (storeId: string) => mutateRecord(PAY_MERCHANT_STORES_REOPEN, { storeId }),
  availability: (productId: string, signal?: AbortSignal) => queryRecord(PAY_MERCHANT_CATALOG_AVAILABILITY_GET, { productId }, signal),
  setAvailability: (input: { productId: string; storeId: string; channel: SaleChannel; sold: boolean }) =>
    mutateRecord(PAY_MERCHANT_CATALOG_AVAILABILITY_SET, input),
});
