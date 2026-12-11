import { type MerchantCategoryView } from '@intafaced/contracts/business-category';
import type { PortalTools } from '../../api-tools';
import './category-refusals';
import { PAY_MERCHANT_CATEGORY_GET, PAY_MERCHANT_CATEGORY_CHOOSE } from '@intafaced/contracts/pay-merchant-procedures';

export type CategoryView = MerchantCategoryView;
export type CategoryTerms = CategoryView['policy']['categories'][number];

export const categoryApi = ({ queryRecord, mutateRecord }: PortalTools) => ({
  merchantCategory: (merchantId: string, signal?: AbortSignal) => queryRecord(PAY_MERCHANT_CATEGORY_GET, { merchantId }, signal),
  merchantCategoryChoose: (merchantId: string, categoryKey: string, expectedTableVersion: number) =>
    mutateRecord(PAY_MERCHANT_CATEGORY_CHOOSE, { merchantId, categoryKey, expectedTableVersion }),
});
