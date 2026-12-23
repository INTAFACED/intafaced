import { type PortalTools } from './api-tools';
import { PAY_MERCHANT_ME, PAY_MERCHANT_MY_ACCESS } from '@intafaced/contracts/pay-merchant-procedures';
import { PAY_MERCHANT_OPS_TEAM_ME } from '@intafaced/contracts/pay-merchant-ops-procedures';

export const coreApi = ({ queryRecord }: PortalTools) => ({
  myAccess: (signal?: AbortSignal) => queryRecord(PAY_MERCHANT_MY_ACCESS, {}, signal),
  merchant: (signal?: AbortSignal) => queryRecord(PAY_MERCHANT_ME, undefined, signal),
  teamMe: (signal?: AbortSignal) => queryRecord(PAY_MERCHANT_OPS_TEAM_ME, {}, signal),
});
