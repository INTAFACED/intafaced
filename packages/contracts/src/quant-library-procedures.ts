import { z } from 'zod';
import { defineProcedure, type Refusals, type RefusalStatus } from './procedure.js';
import {
  QUANT_LIBRARY_TAGS,
  QUANT_LISTING_DESCRIPTION_MAX,
  QUANT_LISTING_TAGS_MAX,
  QUANT_LISTING_TITLE_MAX,
  QUANT_LISTING_VISIBILITIES,
  QUANT_REVIEW_TEXT_MAX,
  quantLibraryOptionsSchema,
  quantLibraryPageSchema,
  quantLineageReadSchema,
  quantLineageSchema,
  quantListingCheckSchema,
  quantListingPageSchema,
  quantListingPreviewSchema,
  quantListingSchema,
  quantMyListingsSchema,
} from './quant-library.js';

const ACCESS = { caller: 'jurisdiction', module: 'quant', plane: 'fiat' } as const;

const STATUS = {
  'quant.studio_not_found': 'NOT_FOUND',
  'quant.listing_not_found': 'NOT_FOUND',
  'quant.listing_access_denied': 'FORBIDDEN',
  'quant.listing_source_protected': 'FORBIDDEN',
  'quant.listing_stale': 'CONFLICT',
  'quant.database_url_unset': 'PRECONDITION_FAILED',
  'quant.database_pool_max_unset': 'PRECONDITION_FAILED',
  'quant.library_licences_unset': 'PRECONDITION_FAILED',
  'quant.realism_checklist_unset': 'PRECONDITION_FAILED',
  'quant.realism_checklist_unaccepted': 'PRECONDITION_FAILED',
  'quant.listing_check_failed': 'PRECONDITION_FAILED',
  'quant.review_needs_run': 'PRECONDITION_FAILED',
  'quant.params_invalid': 'BAD_REQUEST',
  'quant.list_cursor_invalid': 'BAD_REQUEST',
} as const satisfies Refusals;
type QuantRefusalCode = keyof typeof STATUS;
const pick = (codes: readonly QuantRefusalCode[]): Refusals =>
  Object.freeze(Object.fromEntries(codes.map((code): [string, RefusalStatus] => [code, STATUS[code]])));
const refuse = (...more: QuantRefusalCode[]): Refusals => pick(['quant.database_url_unset', 'quant.database_pool_max_unset', ...more]);

const base = { service: 'svc-quant', module: 'quant', transport: 'trpc', access: ACCESS } as const;

const accountField = { accountId: z.string().guid().optional() };
const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const OTHER = '33333333-3333-4333-8333-333333333333';
const listingId = z.string().min(1).max(64);

const listingDetails = {
  strategyId: z.string().min(1).max(128),
  strategyVersion: z.number().int().positive(),
  title: z.string().max(QUANT_LISTING_TITLE_MAX),
  description: z.string().max(QUANT_LISTING_DESCRIPTION_MAX),
  tags: z.array(z.enum(QUANT_LIBRARY_TAGS)).max(QUANT_LISTING_TAGS_MAX),
  visibility: z.enum(QUANT_LISTING_VISIBILITIES),
  licence: z.string().max(200),
};
const DETAILS = {
  strategyId: 's-1',
  strategyVersion: 1,
  title: 'TEST trend',
  description: 'A moving-average cross.',
  tags: ['trend'],
  visibility: 'open',
  licence: 'MIT',
} as const;

export const QUANT_LIBRARY_OPTIONS = defineProcedure({
  ...base,
  name: 'quant.library.options',
  kind: 'query',
  path: 'library.options',
  refusals: pick([]),
  input: z.object({ ...accountField }).optional(),
  output: quantLibraryOptionsSchema,
  samples: [{ verdict: 'accept', input: {} }, { verdict: 'accept' }, { verdict: 'refuse', input: { accountId: 'not-a-uuid' } }],
});

export const QUANT_LIBRARY_CHECK = defineProcedure({
  ...base,
  name: 'quant.library.check',
  kind: 'query',
  path: 'library.check',
  refusals: refuse('quant.library_licences_unset', 'quant.params_invalid', 'quant.studio_not_found'),
  input: z.object({ ...listingDetails, ...accountField }),
  output: quantListingCheckSchema,
  samples: [
    { verdict: 'accept', input: DETAILS },
    { verdict: 'refuse', input: { ...DETAILS, tags: ['trend', 'swing', 'momentum', 'breakout'] } },
    { verdict: 'refuse', input: { ...DETAILS, visibility: 'public' } },
    { verdict: 'refuse', input: { ...DETAILS, strategyVersion: 0 } },
  ],
});

export const QUANT_LIBRARY_PUBLISH = defineProcedure({
  ...base,
  name: 'quant.library.publish',
  kind: 'mutation',
  path: 'library.publish',
  refusals: refuse(
    'quant.studio_not_found',
    'quant.listing_stale',
    'quant.library_licences_unset',
    'quant.params_invalid',
    'quant.listing_check_failed',
    'quant.realism_checklist_unset',
    'quant.realism_checklist_unaccepted',
  ),
  input: z.object({
    ...listingDetails,
    checklistVersion: z.string().max(200),
    checklistAccepted: z.boolean(),
    ...accountField,
  }),
  output: quantListingSchema,
  samples: [
    { verdict: 'accept', input: { ...DETAILS, checklistVersion: 'v1', checklistAccepted: true } },
    { verdict: 'refuse', input: DETAILS },
    { verdict: 'refuse', input: { ...DETAILS, checklistVersion: 'v1', checklistAccepted: 'yes' } },
  ],
});

export const QUANT_LIBRARY_MINE = defineProcedure({
  ...base,
  name: 'quant.library.mine',
  kind: 'query',
  path: 'library.mine',
  refusals: refuse(),
  input: z.object({ ...accountField }).optional(),
  output: quantMyListingsSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'accept', input: { accountId: ACCOUNT } },
    { verdict: 'refuse', input: { accountId: 'not-a-uuid' } },
  ],
});

export const QUANT_LIBRARY_BROWSE = defineProcedure({
  ...base,
  name: 'quant.library.browse',
  kind: 'query',
  path: 'library.browse',
  refusals: refuse('quant.list_cursor_invalid'),
  input: z.object({
    tag: z.enum(QUANT_LIBRARY_TAGS).optional().nullable(),
    limit: z.number().int().min(1).max(50),
    cursor: z.string().max(40).optional().nullable(),
    ...accountField,
  }),
  output: quantLibraryPageSchema,
  samples: [
    { verdict: 'accept', input: { limit: 10 } },
    { verdict: 'accept', input: { tag: 'trend', limit: 10, cursor: '3' } },
    { verdict: 'refuse', input: { limit: 0 } },
    { verdict: 'refuse', input: { tag: 'arbitrage', limit: 10 } },
  ],
});

export const QUANT_LIBRARY_PREVIEW = defineProcedure({
  ...base,
  name: 'quant.library.preview',
  kind: 'query',
  path: 'library.preview',
  refusals: refuse('quant.listing_not_found'),
  input: z.object({ listingId, ...accountField }),
  output: quantListingPreviewSchema,
  samples: [
    { verdict: 'accept', input: { listingId: 'l-1' } },
    { verdict: 'refuse', input: { listingId: '' } },
    { verdict: 'refuse', input: { listingId: 'x'.repeat(65) } },
  ],
});

export const QUANT_LIBRARY_GET = defineProcedure({
  ...base,
  name: 'quant.library.get',
  kind: 'query',
  path: 'library.get',
  refusals: refuse('quant.listing_not_found', 'quant.listing_access_denied'),
  input: z.object({ listingId, ...accountField }),
  output: quantListingPageSchema,
  samples: [
    { verdict: 'accept', input: { listingId: 'l-1' } },
    { verdict: 'refuse', input: {} },
    { verdict: 'refuse', input: { listingId: 'l-1', accountId: 'not-a-uuid' } },
  ],
});

export const QUANT_LIBRARY_REQUEST = defineProcedure({
  ...base,
  name: 'quant.library.request',
  kind: 'mutation',
  path: 'library.request',
  refusals: refuse('quant.listing_not_found', 'quant.params_invalid'),
  input: z.object({ listingId, seq: z.number().int().nonnegative(), ...accountField }),
  output: quantListingPreviewSchema,
  samples: [
    { verdict: 'accept', input: { listingId: 'l-1', seq: 0 } },
    { verdict: 'refuse', input: { listingId: 'l-1', seq: -1 } },
    { verdict: 'refuse', input: { listingId: 'l-1' } },
  ],
});

const accessInput = z.object({ listingId, userId: z.string().max(64), seq: z.number().int().nonnegative(), ...accountField });
const accessRefusals = refuse('quant.listing_not_found', 'quant.params_invalid');
const accessSamples = [
  { verdict: 'accept', input: { listingId: 'l-1', userId: OTHER, seq: 0 } },
  { verdict: 'refuse', input: { listingId: 'l-1', userId: OTHER } },
  { verdict: 'refuse', input: { listingId: 'l-1', userId: 'x'.repeat(65), seq: 0 } },
] as const;

export const QUANT_LIBRARY_GRANT = defineProcedure({
  ...base,
  name: 'quant.library.grant',
  kind: 'mutation',
  path: 'library.grant',
  refusals: accessRefusals,
  input: accessInput,
  output: quantListingSchema,
  samples: accessSamples,
});

export const QUANT_LIBRARY_REVOKE = defineProcedure({
  ...base,
  name: 'quant.library.revoke',
  kind: 'mutation',
  path: 'library.revoke',
  refusals: accessRefusals,
  input: accessInput,
  output: quantListingSchema,
  samples: accessSamples,
});

export const QUANT_LIBRARY_CLONE = defineProcedure({
  ...base,
  name: 'quant.library.clone',
  kind: 'mutation',
  path: 'library.clone',
  refusals: refuse('quant.listing_not_found', 'quant.listing_access_denied', 'quant.listing_source_protected'),
  input: z.object({ listingId, ...accountField }),
  output: quantLineageSchema,
  samples: [
    { verdict: 'accept', input: { listingId: 'l-1' } },
    { verdict: 'refuse', input: { listingId: '' } },
    { verdict: 'refuse', input: { listingId: 7 } },
  ],
});

export const QUANT_LIBRARY_LINEAGE = defineProcedure({
  ...base,
  name: 'quant.library.lineage',
  kind: 'query',
  path: 'library.lineage',
  refusals: refuse('quant.studio_not_found'),
  input: z.object({ strategyId: z.string().min(1).max(128), ...accountField }),
  output: quantLineageReadSchema,
  samples: [
    { verdict: 'accept', input: { strategyId: 's-1' } },
    { verdict: 'refuse', input: { strategyId: '' } },
    { verdict: 'refuse', input: { strategyId: 'x'.repeat(129) } },
  ],
});

export const QUANT_LIBRARY_REVIEW = defineProcedure({
  ...base,
  name: 'quant.library.review',
  kind: 'mutation',
  path: 'library.review',
  refusals: refuse(
    'quant.listing_not_found',
    'quant.listing_access_denied',
    'quant.params_invalid',
    'quant.review_needs_run',
    'quant.listing_check_failed',
  ),
  input: z.object({ listingId, text: z.string().max(QUANT_REVIEW_TEXT_MAX), ...accountField }),
  output: quantListingPageSchema,
  samples: [
    { verdict: 'accept', input: { listingId: 'l-1', text: 'Clear rules.' } },
    { verdict: 'refuse', input: { listingId: 'l-1' } },
    { verdict: 'refuse', input: { listingId: 'l-1', text: 'x'.repeat(QUANT_REVIEW_TEXT_MAX + 1) } },
  ],
});

export type QuantListingCheckInput = Omit<z.infer<typeof QUANT_LIBRARY_CHECK.input>, 'accountId'>;
export type QuantListingPublishInput = Omit<z.infer<typeof QUANT_LIBRARY_PUBLISH.input>, 'accountId'>;

export const QUANT_LIBRARY_PROCEDURES = [
  QUANT_LIBRARY_OPTIONS,
  QUANT_LIBRARY_CHECK,
  QUANT_LIBRARY_PUBLISH,
  QUANT_LIBRARY_MINE,
  QUANT_LIBRARY_BROWSE,
  QUANT_LIBRARY_PREVIEW,
  QUANT_LIBRARY_GET,
  QUANT_LIBRARY_REQUEST,
  QUANT_LIBRARY_GRANT,
  QUANT_LIBRARY_REVOKE,
  QUANT_LIBRARY_CLONE,
  QUANT_LIBRARY_LINEAGE,
  QUANT_LIBRARY_REVIEW,
] as const;
