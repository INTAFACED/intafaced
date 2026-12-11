import type { z } from 'zod';
import { merchantPartnerTermsSchema } from '@intafaced/contracts/merchant-metrics';
import { registerRefusals } from '../refusal';
import type { PortalTools } from '../api-tools';
import { mc } from './copy';
import { PAY_MERCHANT_METRICS_PARTNER_TERMS } from '@intafaced/contracts/pay-merchant-metrics-procedures';

const partnerTermsSchema = merchantPartnerTermsSchema;
export type PartnerTerms = z.infer<typeof partnerTermsSchema>;

const PARTNER_TERMS_UNAVAILABLE = 'pay.partner_terms_unavailable';
registerRefusals({ [PARTNER_TERMS_UNAVAILABLE]: () => mc.t('rPartnerTermsUnavailable') });

export const partnerTermsApi = ({ queryRecord }: PortalTools) => ({
  partnerTerms: (merchantId: string, signal?: AbortSignal) => queryRecord(PAY_MERCHANT_METRICS_PARTNER_TERMS, { merchantId }, signal),
});
