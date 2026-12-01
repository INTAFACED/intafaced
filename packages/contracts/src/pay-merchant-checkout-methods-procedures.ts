import { defineProcedure } from './procedure.js';
import {
  CHECKOUT_METHODS,
  type CheckoutMethodRule,
  checkoutMethodOfferSchema,
  checkoutMethodsPreviewInputSchema,
  checkoutMethodsGetInputSchema,
  checkoutMethodsSchema,
  checkoutMethodsSaveInputSchema,
  checkoutMethodsSavedSchema,
} from './merchant-checkout-methods.js';

// Written by tooling/codemod/call-records from the router; edit freely, the codemod only appends.
/** svc-pay `merchantCheckoutMethods.*`, one record per call: svc-pay mounts each (`mountRecord`) and every app caller calls it by its record. */

const base = { service: 'svc-pay', module: 'pay', transport: 'trpc' } as const;

const RULE_BOUNDS = 'a rule asset is named exactly when a minimum or a maximum is';

/** Every catalogue method once, on and with no bounds: a save the service accepts. */
const SAMPLE_RULES: readonly CheckoutMethodRule[] = CHECKOUT_METHODS.map((method) => ({
  method,
  enabled: true,
  ruleAsset: null,
  minAmount: null,
  maxAmount: null,
}));
const saveSample = (methods: readonly object[]) => ({ requestId: '11111111-1111-4111-8111-111111111111', expectedVersion: 0, methods });

export const PAY_MERCHANT_CHECKOUT_METHODS_PREVIEW = defineProcedure({
  ...base,
  name: 'pay.merchantCheckoutMethods.preview',
  kind: 'query',
  path: 'merchantCheckoutMethods.preview',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: checkoutMethodsPreviewInputSchema,
  checks: { rule_amount_holds: { at: 'input.amount', says: 'must be greater than zero' } },
  output: checkoutMethodOfferSchema,
  samples: [
    { verdict: 'accept', input: { country: 'en', currency: 'USDC' } },
    { verdict: 'refuse', input: 42 },
    { verdict: 'refuse', by: 'rule_amount_holds', input: { country: 'en', currency: 'USDC', amount: '0' } },
  ],
});

export const PAY_MERCHANT_CHECKOUT_METHODS_GET = defineProcedure({
  ...base,
  name: 'pay.merchantCheckoutMethods.get',
  kind: 'query',
  path: 'merchantCheckoutMethods.get',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: checkoutMethodsGetInputSchema,
  output: checkoutMethodsSchema,
  outputChecks: {
    rule_bounds_hold: { at: 'output.methods[].rule', says: RULE_BOUNDS },
    rule_amount_holds: { at: ['output.methods[].rule.minAmount', 'output.methods[].rule.maxAmount'], says: 'must be greater than zero' },
  },
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_CHECKOUT_METHODS_SAVE = defineProcedure({
  ...base,
  name: 'pay.merchantCheckoutMethods.save',
  kind: 'mutation',
  path: 'merchantCheckoutMethods.save',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay', check: 'teamMember' },
  refusals: {},
  input: checkoutMethodsSaveInputSchema,
  checks: {
    every_method_once: { at: 'input', says: 'name every method exactly once' },
    rule_bounds_hold: { at: 'input.methods[]', says: RULE_BOUNDS },
    rule_amount_holds: { at: ['input.methods[].minAmount', 'input.methods[].maxAmount'], says: 'must be greater than zero' },
  },
  output: checkoutMethodsSavedSchema,
  outputChecks: {
    rule_bounds_hold: { at: 'output.methods.methods[].rule', says: RULE_BOUNDS },
    rule_amount_holds: {
      at: ['output.methods.methods[].rule.minAmount', 'output.methods.methods[].rule.maxAmount'],
      says: 'must be greater than zero',
    },
  },
  samples: [
    { verdict: 'accept', input: saveSample(SAMPLE_RULES) },
    { verdict: 'refuse', input: 42 },
    { verdict: 'refuse', by: 'every_method_once', input: saveSample(SAMPLE_RULES.map((r) => ({ ...r, method: 'crypto' }))) },
    {
      verdict: 'refuse',
      by: 'rule_bounds_hold',
      input: saveSample(SAMPLE_RULES.map((r, i) => (i === 0 ? { ...r, ruleAsset: 'USDT' } : r))),
    },
    {
      verdict: 'refuse',
      by: 'rule_amount_holds',
      input: saveSample(SAMPLE_RULES.map((r, i) => (i === 0 ? { ...r, ruleAsset: 'USDT', minAmount: '0' } : r))),
    },
  ],
});
