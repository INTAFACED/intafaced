import type { RedesignRoute } from './route.js';
import { WIDGET_SETTINGS_ROUTES } from './widget-settings.js';
import { OPTIONS_ACCOUNT_ROUTES } from './options-account.js';
import { OPTIONS_CHAINS_ROUTES } from './options-chains.js';
import { INSTRUMENT_ROUTES } from './instruments.js';
import { FUTURES_ROUTES } from './futures.js';
import { ORDER_MARGIN_ROUTES } from './orders-margin.js';

/** Every redesign route the edge answers; `routes.test.ts` holds it equal to `stored-shapes.json`, one route per key. */
export const REDESIGN_ROUTES: readonly RedesignRoute[] = [
  ...WIDGET_SETTINGS_ROUTES,
  ...OPTIONS_ACCOUNT_ROUTES,
  ...OPTIONS_CHAINS_ROUTES,
  ...INSTRUMENT_ROUTES,
  ...FUTURES_ROUTES,
  ...ORDER_MARGIN_ROUTES,
];
