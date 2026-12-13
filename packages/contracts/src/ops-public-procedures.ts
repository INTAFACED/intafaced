import { eachWorkKindOnce, homeConfigReplySchema } from './home-work-items.js';
import { outreachPublicSettingsSchema } from './outreach-public.js';
import { defineProcedure } from './procedure.js';
import { everyPriceAboveZero, onePricePerAsset, valuationPricesReplySchema } from './valuation-prices.js';

const base = { service: 'svc-ops', module: 'ops', transport: 'trpc', kind: 'query', access: { caller: 'public' }, refusals: {} } as const;

export const OPS_HOME_CONFIG = defineProcedure({
  ...base,
  name: 'ops.home.config',
  path: 'home.config',
  output: homeConfigReplySchema,
  accept: { eachKindOnce: { says: 'no kind appears twice in workListOrder', holds: eachWorkKindOnce } },
});

export const OPS_VALUATION_PRICES = defineProcedure({
  ...base,
  name: 'ops.valuation.prices',
  path: 'valuation.prices',
  output: valuationPricesReplySchema,
  accept: {
    aboveZero: { says: 'every published price is greater than zero', holds: everyPriceAboveZero },
    onePerAsset: { says: 'no asset is priced twice', holds: onePricePerAsset },
  },
});

export const OPS_OUTREACH_PUBLIC_SETTINGS = defineProcedure({
  ...base,
  name: 'ops.outreach.publicSettings',
  path: 'outreach.publicSettings',
  refusals: { 'ops.crm.storage_unconfigured': 'PRECONDITION_FAILED' },
  output: outreachPublicSettingsSchema,
});

export const OPS_PUBLIC_PROCEDURES = [OPS_HOME_CONFIG, OPS_VALUATION_PRICES, OPS_OUTREACH_PUBLIC_SETTINGS] as const;
