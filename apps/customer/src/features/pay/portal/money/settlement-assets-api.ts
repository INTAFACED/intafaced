import type { z } from 'zod';
import { merchantSettlementAssetsSchema } from '@intafaced/contracts/merchant-metrics';
import { registerRefusals } from '../refusal';
import type { PortalTools } from '../api-tools';
import { mc } from './copy';
import { PAY_MERCHANT_METRICS_SETTLEMENT_ASSETS } from '@intafaced/contracts/pay-merchant-metrics-procedures';

export const settlementAssetsSchema = merchantSettlementAssetsSchema;
export type SettlementAssets = z.infer<typeof settlementAssetsSchema>;

const SETTLEMENT_ASSETS_UNSET = 'pay.settlement_assets_unset';
registerRefusals({ [SETTLEMENT_ASSETS_UNSET]: () => mc.t('rSettlementAssetsUnset') });

export const settlementAssetsApi = ({ queryRecord }: PortalTools) => ({
  settlementAssets: (merchantId: string, signal?: AbortSignal) =>
    queryRecord(PAY_MERCHANT_METRICS_SETTLEMENT_ASSETS, { merchantId }, signal),
});
