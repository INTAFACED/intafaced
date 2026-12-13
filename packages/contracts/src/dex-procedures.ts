import { z } from 'zod';
import { defineProcedure, NO_INPUT, type Refusals, type RefusalStatus } from './procedure.js';
import {
  dexAuthChallengeInputSchema,
  dexAuthChallengeOutputSchema,
  dexAuthLogoutInputSchema,
  dexAuthLogoutOutputSchema,
  dexAuthRefreshInputSchema,
  dexAuthSessionOutputSchema,
  dexAuthVerifyInputSchema,
  dexOrdersCountInputSchema,
  dexOrdersCountOutputSchema,
} from './protocol-dex-orders.js';

const JURISDICTION = { caller: 'jurisdiction', module: 'dex', plane: 'protocol' } as const;
const base = { service: 'svc-dex', module: 'dex', transport: 'trpc' } as const;

const STATUS = {
  'dex.quote.no_venue_configured': 'SERVICE_UNAVAILABLE',
  'dex.quote.no_venue_available': 'SERVICE_UNAVAILABLE',
  'dex.quote.stale': 'SERVICE_UNAVAILABLE',
  'dex.quote.no_liquidity': 'NOT_FOUND',
  'dex.quote.depth_unset': 'PRECONDITION_FAILED',
  'dex.quote.max_age_unset': 'PRECONDITION_FAILED',
  'dex.quote.missing_finality': 'SERVICE_UNAVAILABLE',
  'dex.quote.reorg_unconfirmed': 'SERVICE_UNAVAILABLE',
  'dex.quote.unknown': 'SERVICE_UNAVAILABLE',
  'dex.quote.hide_list_unset': 'PRECONDITION_FAILED',
  'dex.quote.hide_list_unavailable': 'SERVICE_UNAVAILABLE',
  'dex.quote.market_hidden': 'NOT_FOUND',
  'dex.quote.pool_hidden': 'NOT_FOUND',
  'dex.internal_book_fee_unset': 'SERVICE_UNAVAILABLE',
  'dex.auth.session_unset': 'PRECONDITION_FAILED',
  'dex.auth.lifetime_unset': 'PRECONDITION_FAILED',
  'dex.order.cap_unset': 'PRECONDITION_FAILED',
  'dex.auth.challenge_invalid': 'BAD_REQUEST',
  'dex.auth.challenge_replayed': 'CONFLICT',
  'dex.auth.signature_not_owner': 'UNAUTHORIZED',
  'dex.auth.unauthenticated': 'UNAUTHORIZED',
} as const satisfies Record<string, RefusalStatus>;
type Code = keyof typeof STATUS;
const refuse = (...codes: Code[]): Refusals => Object.freeze(Object.fromEntries(codes.map((c) => [c, STATUS[c]])));

const SESSION_UNSET = ['dex.auth.session_unset', 'dex.auth.lifetime_unset', 'dex.order.cap_unset'] as const;

const dexInternalBookHonestySchema = z.discriminatedUnion('enabled', [
  z.object({
    enabled: z.literal(true),
    priced: z.boolean().optional(),
    custodial: z.literal(true),
    plane: z.literal('fiat'),
    venueKind: z.literal('internal'),
    amm: z.literal(false),
  }),
  z.object({ enabled: z.literal(false), amm: z.literal(false) }),
]);

const dexBestExHonestySchema = z.union([
  z.object({ ok: z.literal(true), claimed: z.literal(false) }),
  z.object({ ok: z.literal(true), claimed: z.literal(true), ownerBestExLaw: z.string().min(1) }),
  z.object({
    ok: z.literal(false),
    reason: z.literal('best_ex_unset'),
    code: z.literal('venue.best_ex_claim_unset'),
    detail: z.string(),
  }),
]);

export const dexDoorHonestySchema = z.object({
  serviceHoldsBalances: z.literal(false),
  internalBook: dexInternalBookHonestySchema,
  ammVenueWired: z.boolean(),
  externalVenueWired: z.boolean(),
  bestEx: dexBestExHonestySchema,
});
export type DexDoorHonesty = z.infer<typeof dexDoorHonestySchema>;

export const DEX_HEALTH = defineProcedure({
  ...base,
  name: 'dex.health',
  kind: 'query',
  path: 'health',
  access: { caller: 'public' },
  refusals: refuse(),
  input: NO_INPUT,
  output: z.object({ ok: z.literal(true), service: z.literal('svc-dex'), ...dexDoorHonestySchema.shape }),
  samples: [{ verdict: 'accept' }],
});
export type DexHealth = z.output<typeof DEX_HEALTH.output>;

const decimal = z.string().regex(/^\d+(\.\d{1,18})?$/, 'amounts are decimal strings with at most 18 decimal places');

const unavailableReasonSchema = z.enum([
  'unreachable',
  'malformed',
  'not_ready',
  'stale',
  'clock_skew',
  'no_depth',
  'unknown',
  'missing_finality',
  'reorg_unconfirmed',
]);

export const dexRouteSchema = z.object({
  kind: z.enum(['quote', 'preview']),
  executable: z.boolean(),
  legs: z.array(
    z.object({
      venue: z.string(),
      kind: z.enum(['book', 'pool']),
      qty: z.string(),
      quoteAmount: z.string(),
      effectivePrice: z.string(),
    }),
  ),
  filledQty: z.string(),
  unfilledQty: z.string(),
  totalQuoteAmount: z.string(),
});

const dexQuoteOutputSchema = z.object({
  symbol: z.string(),
  side: z.enum(['buy', 'sell']),
  route: dexRouteSchema,
  venues: z.array(
    z.object({
      venueId: z.string(),
      venueKind: z.string(),
      kind: z.enum(['book', 'pool']),
      plane: z.enum(['protocol', 'fiat', 'external']),
      custodial: z.boolean(),
      feeBps: z.number().int(),
      settlementCost: z.string(),
      fillableQty: z.string(),
      quoteAmount: z.string(),
      observedAt: z.string(),
      ageMs: z.number().int(),
      latencyMs: z.number().int(),
    }),
  ),
  unavailable: z.array(
    z.object({
      venueId: z.string(),
      plane: z.enum(['protocol', 'fiat', 'external']),
      reason: unavailableReasonSchema,
      detail: z.string(),
    }),
  ),
  venuesConfigured: z.number().int(),
  degraded: z.boolean(),
  singleVenue: z.boolean(),
  asOf: z.string(),
  ageMs: z.number().int(),
  maxAgeMs: z.number().int(),
  custodialLegs: z.boolean(),
  executable: z.boolean(),
  comparableSettlement: z.boolean(),
  nonExecutableReason: z.enum(['custodial_settlement', 'incomparable_settlement', 'degraded', 'not_final']).nullable(),
  ...dexDoorHonestySchema.shape,
});

export const DEX_QUOTE = defineProcedure({
  ...base,
  name: 'dex.quote',
  kind: 'query',
  path: 'quote',
  access: JURISDICTION,
  refusals: refuse(
    'dex.quote.no_venue_configured',
    'dex.quote.no_venue_available',
    'dex.quote.stale',
    'dex.quote.no_liquidity',
    'dex.quote.depth_unset',
    'dex.quote.max_age_unset',
    'dex.quote.missing_finality',
    'dex.quote.reorg_unconfirmed',
    'dex.quote.unknown',
    'dex.quote.hide_list_unset',
    'dex.quote.hide_list_unavailable',
    'dex.quote.market_hidden',
    'dex.quote.pool_hidden',
    'dex.internal_book_fee_unset',
  ),
  input: z.object({ symbol: z.string().min(1).max(64), side: z.enum(['buy', 'sell']), qty: decimal }),
  output: dexQuoteOutputSchema,
  samples: [
    { verdict: 'accept', input: { symbol: 'ETH-USDC', side: 'buy', qty: '1.5' } },
    { verdict: 'refuse', input: { symbol: 'ETH-USDC', side: 'buy', qty: '1.0000000000000000001' } },
    { verdict: 'refuse', input: { symbol: '', side: 'sell', qty: '1' } },
  ],
});
export type DexQuote = z.output<typeof DEX_QUOTE.output>;

const WALLET = '0x' + 'a'.repeat(40);

export const DEX_AUTH_CHALLENGE = defineProcedure({
  ...base,
  name: 'dex.auth.challenge',
  kind: 'mutation',
  path: 'auth.challenge',
  access: JURISDICTION,
  refusals: refuse(...SESSION_UNSET),
  input: dexAuthChallengeInputSchema,
  output: dexAuthChallengeOutputSchema,
  samples: [
    { verdict: 'accept', input: { address: WALLET, chainId: 84532 } },
    { verdict: 'refuse', input: { address: 'not-a-wallet', chainId: 84532 } },
    { verdict: 'refuse', input: { address: WALLET, chainId: 0 } },
  ],
});

export const DEX_AUTH_VERIFY = defineProcedure({
  ...base,
  name: 'dex.auth.verify',
  kind: 'mutation',
  path: 'auth.verify',
  access: JURISDICTION,
  refusals: refuse(...SESSION_UNSET, 'dex.auth.challenge_invalid', 'dex.auth.challenge_replayed', 'dex.auth.signature_not_owner'),
  input: dexAuthVerifyInputSchema,
  output: dexAuthSessionOutputSchema,
  samples: [
    { verdict: 'accept', input: { challenge: 'sealed', signature: '0x' + 'ab'.repeat(65) } },
    { verdict: 'refuse', input: { challenge: 'sealed', signature: 'unsigned' } },
  ],
});

export const DEX_AUTH_REFRESH = defineProcedure({
  ...base,
  name: 'dex.auth.refresh',
  kind: 'mutation',
  path: 'auth.refresh',
  access: JURISDICTION,
  refusals: refuse(...SESSION_UNSET, 'dex.auth.unauthenticated'),
  input: dexAuthRefreshInputSchema,
  output: dexAuthSessionOutputSchema,
  samples: [
    { verdict: 'accept', input: { refreshToken: 'sealed' } },
    { verdict: 'refuse', input: { refreshToken: '' } },
  ],
});

export const DEX_AUTH_LOGOUT = defineProcedure({
  ...base,
  name: 'dex.auth.logout',
  kind: 'mutation',
  path: 'auth.logout',
  access: JURISDICTION,
  refusals: refuse(...SESSION_UNSET, 'dex.auth.unauthenticated'),
  input: dexAuthLogoutInputSchema,
  output: dexAuthLogoutOutputSchema,
  samples: [
    { verdict: 'accept', input: { accessToken: 'sealed' } },
    { verdict: 'refuse', input: { accessToken: '' } },
  ],
});

export const DEX_AUTH_LOGOUT_ALL = defineProcedure({
  ...base,
  name: 'dex.auth.logoutAll',
  kind: 'mutation',
  path: 'auth.logoutAll',
  access: JURISDICTION,
  refusals: refuse(...SESSION_UNSET, 'dex.auth.unauthenticated'),
  input: dexAuthLogoutInputSchema,
  output: dexAuthLogoutOutputSchema,
  samples: [
    { verdict: 'accept', input: { accessToken: 'sealed' } },
    { verdict: 'refuse', input: { accessToken: '' } },
  ],
});

export const DEX_ORDERS_COUNT = defineProcedure({
  ...base,
  name: 'dex.orders.count',
  kind: 'mutation',
  path: 'orders.count',
  access: JURISDICTION,
  refusals: refuse(),
  input: dexOrdersCountInputSchema,
  output: dexOrdersCountOutputSchema,
  samples: [
    { verdict: 'accept', input: { wallet: WALLET } },
    { verdict: 'refuse', input: { wallet: '0x1' } },
  ],
});
