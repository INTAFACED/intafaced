import { defineProcedure } from './procedure.js';
import {
  checkoutBrandingGetInputSchema,
  checkoutBrandingSchema,
  checkoutBrandingSaveInputSchema,
  checkoutBrandingSavedSchema,
} from './merchant-checkout-branding.js';

const base = { service: 'svc-pay', module: 'pay', transport: 'trpc' } as const;

export const PAY_MERCHANT_CHECKOUT_BRANDING_GET = defineProcedure({
  ...base,
  name: 'pay.merchantCheckout.branding.get',
  kind: 'query',
  path: 'merchantCheckout.branding.get',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: checkoutBrandingGetInputSchema,
  output: checkoutBrandingSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_CHECKOUT_BRANDING_SAVE = defineProcedure({
  ...base,
  name: 'pay.merchantCheckout.branding.save',
  kind: 'mutation',
  path: 'merchantCheckout.branding.save',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay', check: 'teamMember' },
  refusals: {},
  input: checkoutBrandingSaveInputSchema,
  output: checkoutBrandingSavedSchema,
  samples: [
    { verdict: 'accept', input: { requestId: '11111111-1111-4111-8111-111111111111', expectedVersion: 0, brandColor: '#000000' } },
    { verdict: 'refuse', input: 42 },
  ],
});
