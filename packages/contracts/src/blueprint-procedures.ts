import { z } from 'zod';
import {
  blueprintExportSchema,
  blueprintSchema,
  cardInput,
  cardOfInput,
  cardOpenerSchema,
  cardRenderSchema,
  cardShareSchema,
  createShareInput,
  eraseReceiptSchema,
  mentorMatchSchema,
  onboardInput,
  onboardOutput,
  setVisibilityInput,
  shareIdInput,
} from './blueprint.js';
import { defineProcedure, NO_INPUT, type Refusals, type RefusalStatus } from './procedure.js';

const READ = { caller: 'scope', scope: 'blueprint:read', module: 'blueprint' } as const;
const WRITE = { caller: 'scope', scope: 'blueprint:write', module: 'blueprint' } as const;
const base = { service: 'svc-blueprint', module: 'blueprint', transport: 'trpc' } as const;

const refuse = (codes: Readonly<Record<string, RefusalStatus>> = {}): Refusals => Object.freeze({ ...codes });
const NOT_FOUND = { 'blueprint.not_found': 'NOT_FOUND' } as const;

const ID = '22222222-2222-4222-8222-222222222222';
const ANSWER = { key: 'placeholder', value: 'a' };

export const BLUEPRINT_HEALTH = defineProcedure({
  ...base,
  name: 'blueprint.health',
  kind: 'query',
  path: 'health',
  access: { caller: 'public' },
  refusals: refuse(),
  input: NO_INPUT,
  output: z.object({ ok: z.boolean(), service: z.literal('svc-blueprint') }),
  samples: [{ verdict: 'accept' }],
});

export const BLUEPRINT_ONBOARD = defineProcedure({
  ...base,
  name: 'blueprint.onboard',
  kind: 'mutation',
  path: 'onboard',
  access: WRITE,
  refusals: refuse({
    ...NOT_FOUND,
    'blueprint.crew_not_found': 'NOT_FOUND',
    'blueprint.crew_full': 'CONFLICT',
    'blueprint.crew_capacity_unset': 'PRECONDITION_FAILED',
    'blueprint.mentor_shortlist_unset': 'PRECONDITION_FAILED',
    'blueprint.season_unset': 'PRECONDITION_FAILED',
  }),
  input: onboardInput.omit({ userId: true }),
  output: onboardOutput,
  samples: [
    { verdict: 'accept', input: { responses: [ANSWER] } },
    { verdict: 'accept', input: { responses: [ANSWER], birthData: { date: '1990-01-01' }, visibility: 'crew', mentorAvailable: true } },
    { verdict: 'refuse', input: { responses: [] } },
    { verdict: 'refuse', input: {} },
  ],
});

export const BLUEPRINT_ME = defineProcedure({
  ...base,
  name: 'blueprint.me',
  kind: 'query',
  path: 'me',
  access: READ,
  refusals: refuse(),
  input: NO_INPUT,
  output: blueprintSchema.nullable(),
  samples: [{ verdict: 'accept' }],
});

export const BLUEPRINT_CARD = defineProcedure({
  ...base,
  name: 'blueprint.card',
  kind: 'query',
  path: 'card',
  access: READ,
  refusals: refuse(NOT_FOUND),
  input: cardInput,
  output: cardRenderSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'accept', input: { size: 'landscape' } },
    { verdict: 'refuse', input: { size: 'square' } },
  ],
});

export const BLUEPRINT_CARD_OF = defineProcedure({
  ...base,
  name: 'blueprint.cardOf',
  checks: { 'blueprint.subject_or_share': { at: 'input', says: 'a subject account or a share id is given' } },
  kind: 'query',
  path: 'cardOf',
  access: READ,
  refusals: refuse(NOT_FOUND),
  input: cardOfInput,
  output: cardRenderSchema,
  samples: [
    { verdict: 'accept', input: { userId: ID } },
    { verdict: 'accept', input: { shareId: ID, size: 'landscape' } },
    { verdict: 'refuse', input: { size: 'portrait' }, by: 'blueprint.subject_or_share' },
    { verdict: 'refuse', input: { userId: 'not-an-id' } },
  ],
});

export const BLUEPRINT_SHARES_CREATE = defineProcedure({
  ...base,
  name: 'blueprint.shares.create',
  kind: 'mutation',
  path: 'shares.create',
  access: WRITE,
  refusals: refuse({
    ...NOT_FOUND,
    'blueprint.share_limit_unset': 'PRECONDITION_FAILED',
    'blueprint.share_limit_reached': 'CONFLICT',
  }),
  input: createShareInput,
  output: cardShareSchema,
  samples: [
    { verdict: 'accept', input: { size: 'portrait' } },
    { verdict: 'refuse', input: {} },
  ],
});

export const BLUEPRINT_SHARES_LIST = defineProcedure({
  ...base,
  name: 'blueprint.shares.list',
  kind: 'query',
  path: 'shares.list',
  access: READ,
  refusals: refuse(),
  input: NO_INPUT,
  output: z.array(cardShareSchema),
  samples: [{ verdict: 'accept' }],
});

export const BLUEPRINT_SHARES_REVOKE = defineProcedure({
  ...base,
  name: 'blueprint.shares.revoke',
  kind: 'mutation',
  path: 'shares.revoke',
  access: WRITE,
  refusals: refuse(NOT_FOUND),
  input: shareIdInput,
  output: cardShareSchema,
  samples: [
    { verdict: 'accept', input: { shareId: ID } },
    { verdict: 'refuse', input: { shareId: 'x' } },
  ],
});

export const BLUEPRINT_SHARES_OPENERS = defineProcedure({
  ...base,
  name: 'blueprint.shares.openers',
  kind: 'query',
  path: 'shares.openers',
  access: READ,
  refusals: refuse({ ...NOT_FOUND, 'blueprint.opens_list_limit_unset': 'PRECONDITION_FAILED' }),
  input: shareIdInput,
  output: z.array(cardOpenerSchema),
  samples: [
    { verdict: 'accept', input: { shareId: ID } },
    { verdict: 'refuse', input: {} },
  ],
});

export const BLUEPRINT_SET_VISIBILITY = defineProcedure({
  ...base,
  name: 'blueprint.setVisibility',
  kind: 'mutation',
  path: 'setVisibility',
  access: WRITE,
  refusals: refuse(NOT_FOUND),
  input: setVisibilityInput.omit({ userId: true }),
  output: blueprintSchema,
  samples: [
    { verdict: 'accept', input: { visibility: 'crew' } },
    { verdict: 'refuse', input: { visibility: 'everyone' } },
  ],
});

export const BLUEPRINT_MENTORS = defineProcedure({
  ...base,
  name: 'blueprint.mentors',
  kind: 'query',
  path: 'mentors',
  access: READ,
  refusals: refuse(),
  input: NO_INPUT,
  output: z.array(mentorMatchSchema),
  samples: [{ verdict: 'accept' }],
});

export const BLUEPRINT_EXPORT = defineProcedure({
  ...base,
  name: 'blueprint.export',
  kind: 'query',
  path: 'export',
  access: READ,
  refusals: refuse(),
  input: NO_INPUT,
  output: blueprintExportSchema,
  samples: [{ verdict: 'accept' }],
});

export const BLUEPRINT_ERASE = defineProcedure({
  ...base,
  name: 'blueprint.erase',
  kind: 'mutation',
  path: 'erase',
  access: WRITE,
  refusals: refuse(),
  input: NO_INPUT,
  output: eraseReceiptSchema,
  samples: [{ verdict: 'accept' }],
});

export const BLUEPRINT_PROCEDURES = [
  BLUEPRINT_HEALTH,
  BLUEPRINT_ONBOARD,
  BLUEPRINT_ME,
  BLUEPRINT_CARD,
  BLUEPRINT_CARD_OF,
  BLUEPRINT_SHARES_CREATE,
  BLUEPRINT_SHARES_LIST,
  BLUEPRINT_SHARES_REVOKE,
  BLUEPRINT_SHARES_OPENERS,
  BLUEPRINT_SET_VISIBILITY,
  BLUEPRINT_MENTORS,
  BLUEPRINT_EXPORT,
  BLUEPRINT_ERASE,
] as const;
