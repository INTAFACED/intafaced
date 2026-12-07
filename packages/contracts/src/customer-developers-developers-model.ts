/**
 * What the customer app's `features/developers/developers-model.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */

export type Protocol = 'rest' | 'websocket' | 'fix';
export type Environment = 'production' | 'sandbox' | 'regional';
export const PROTOCOLS: readonly Protocol[] = ['rest', 'websocket', 'fix'];
export const ENVIRONMENTS: readonly Environment[] = ['production', 'sandbox', 'regional'];
/** The market data products the terms table lists (RC-developer-05). A term svc-trade does not publish reads `not set`. */
export const DATA_PRODUCTS = ['ticker', 'depth_l1', 'depth_l2', 'candles', 'trades', 'index'] as const;
export const DATA_TERMS = ['entitlement', 'redistribution', 'retention', 'privacy', 'commercial'] as const;
