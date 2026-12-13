import type { ApiClient } from '../../../shared/api';
import { coreApi } from './api-core';
import { portalTools } from './api-tools';
import { moneyApi } from './money/api';
import { settlementAssetsApi } from './money/settlement-assets-api';
import { partnerTermsApi } from './money/partner-terms-api';
import { disputeFundsApi } from './payments/dispute-funds-api';
import { paymentsApi } from './payments/api';
import { settingsApi } from './settings/api';
import { catalogApi } from './catalog/api';
import { lookApi } from './payments/look-api';
import { methodsApi } from './payments/methods-api';
import { walletApi } from './payments/wallet-api';

export type PortalApi = ReturnType<typeof createPortalApi>;

export function createPortalApi(api: ApiClient, userId: string | null) {
  const tools = portalTools(api, userId);
  return {
    ...coreApi(tools),
    ...moneyApi(tools),
    ...settlementAssetsApi(tools),
    ...partnerTermsApi(tools),
    ...disputeFundsApi(tools),
    ...paymentsApi(tools),
    ...settingsApi(tools),
    ...catalogApi(tools),
    ...lookApi(tools),
    ...methodsApi(tools),
    ...walletApi(tools),
  };
}
