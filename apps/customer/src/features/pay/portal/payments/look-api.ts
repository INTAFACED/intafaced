import { type CheckoutBrandingSaveInput } from '@intafaced/contracts/merchant-checkout-branding';
import type { PortalTools } from '../api-tools';
import './look-refusals';
import {
  PAY_MERCHANT_CHECKOUT_BRANDING_GET,
  PAY_MERCHANT_CHECKOUT_BRANDING_SAVE,
} from '@intafaced/contracts/pay-merchant-checkout-procedures';

export const lookApi = ({ queryRecord, mutateRecord }: PortalTools) => ({
  checkoutLook: (signal?: AbortSignal) => queryRecord(PAY_MERCHANT_CHECKOUT_BRANDING_GET, {}, signal),
  saveCheckoutLook: (input: Omit<CheckoutBrandingSaveInput, 'brandColor'> & { brandColor: string }) =>
    mutateRecord(PAY_MERCHANT_CHECKOUT_BRANDING_SAVE, input),
});
