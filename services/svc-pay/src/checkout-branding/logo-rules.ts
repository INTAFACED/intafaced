import { CHECKOUT_LOGO_MAX_BYTES_CEILING } from '@intafaced/contracts/merchant-checkout-branding';
import { readImageByteRule } from '../catalog/image-rules.js';

const CHECKOUT_LOGO_MAX_BYTES_ENV = 'PAY_CHECKOUT_LOGO_MAX_BYTES';

export interface CheckoutLogoRule {
  readonly maxBytes: number | null;
}

export function readCheckoutLogoRule(env: Record<string, string | undefined>): CheckoutLogoRule {
  return readImageByteRule(env, CHECKOUT_LOGO_MAX_BYTES_ENV, CHECKOUT_LOGO_MAX_BYTES_CEILING);
}
