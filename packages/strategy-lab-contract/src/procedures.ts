import { z } from 'zod';
import { defineProcedure, type RefusalStatus } from '@intafaced/contracts/procedure';
import {
  confirmRequestSchema,
  deletedIdeaReplySchema,
  draftReplySchema,
  draftRequestSchema,
  elsewhereRequestSchema,
  ideaReplySchema,
  ideaRequestSchema,
  ideasReplySchema,
  marketReplySchema,
  marketsReplySchema,
  strategiesReplySchema,
  strategyReplySchema,
  testReplySchema,
  testRequestSchema,
  testsReplySchema,
} from './schemas.js';

const service = 'svc-strategy-lab';

/** The front door says who is signed in (`/api/lab` there), and one person is one account of the lab. */
const access = { caller: 'person' } as const;

/** Every reason the lab gives for saying no, and the HTTP status it comes with. */
export const REFUSALS = {
  'lab.input_invalid': 'BAD_REQUEST',
  'lab.sign_in': 'UNAUTHORIZED',
  'lab.not_found': 'NOT_FOUND',
  'lab.not_understood': 'BAD_REQUEST',
  'lab.incomplete': 'BAD_REQUEST',
  'lab.contradiction': 'BAD_REQUEST',
  'lab.format_invalid': 'BAD_REQUEST',
  'lab.hash_wrong': 'CONFLICT',
  'lab.market_unknown': 'BAD_REQUEST',
  'lab.market_differs': 'BAD_REQUEST',
  /** There the exchange closes a trade by force before a stop so far away is met, so a test with it would promise too much. */
  'lab.stop_too_wide': 'BAD_REQUEST',
  'lab.period_invalid': 'BAD_REQUEST',
  'lab.period_too_short': 'BAD_REQUEST',
  'lab.period_too_early': 'BAD_REQUEST',
  'lab.candles_missing': 'PRECONDITION_FAILED',
  'lab.source_down': 'SERVICE_UNAVAILABLE',
  'lab.source_wrong': 'SERVICE_UNAVAILABLE',
  'lab.source_old': 'SERVICE_UNAVAILABLE',
  'lab.collecting': 'SERVICE_UNAVAILABLE',
  'lab.held_back_seen': 'CONFLICT',
  'lab.held_back_protected': 'CONFLICT',
  'lab.held_back_used': 'CONFLICT',
  'lab.held_back_none': 'PRECONDITION_FAILED',
  'lab.try_first': 'PRECONDITION_FAILED',
  'lab.cost_unset': 'BAD_REQUEST',
  'lab.app_fee_unset': 'PRECONDITION_FAILED',
  'lab.code_failed': 'BAD_REQUEST',
  'lab.code_too_slow': 'BAD_REQUEST',
  'lab.code_too_big': 'BAD_REQUEST',
  'lab.number_too_big': 'BAD_REQUEST',
  /** Two tests of theirs are still running. */
  'lab.busy': 'TOO_MANY_REQUESTS',
  /** As much as one account may ask in an hour. `waitSeconds` says when there is room again. */
  'lab.hour_full': 'TOO_MANY_REQUESTS',
  'lab.database_down': 'SERVICE_UNAVAILABLE',
} as const satisfies Record<string, RefusalStatus>;
export type RefusalCode = keyof typeof REFUSALS;

const common = { service, transport: 'http', access, refusals: REFUSALS } as const;
const ID = '5b2f8a52-6a0e-4a53-9d0f-0a8f1f2f7b11';

export const LAB_DRAFT = defineProcedure({
  ...common,
  name: 'strategyLab.drafts.create',
  method: 'POST',
  path: '/v1/drafts',
  input: draftRequestSchema,
  output: draftReplySchema,
  samples: [
    { verdict: 'accept', input: { from: 'words', text: 'Buy BTC on the 1 hour chart when the 20 EMA crosses above the 50 EMA' } },
    { verdict: 'refuse', input: { from: 'python', text: 'x' } },
    { verdict: 'refuse', input: { from: 'words', text: '' } },
  ],
});

export const LAB_CONFIRM = defineProcedure({
  ...common,
  name: 'strategyLab.drafts.confirm',
  method: 'POST',
  path: '/v1/drafts/:draftId/confirm',
  params: z.object({ draftId: z.string() }),
  input: confirmRequestSchema,
  output: strategyReplySchema,
  samples: [
    { verdict: 'accept', input: { hash: 'ab'.repeat(32) } },
    { verdict: 'refuse', input: { hash: 'yes' } },
  ],
});

export const LAB_STRATEGIES = defineProcedure({
  ...common,
  name: 'strategyLab.strategies.list',
  method: 'GET',
  path: '/v1/strategies',
  output: strategiesReplySchema,
});

export const LAB_MARKET = defineProcedure({
  ...common,
  name: 'strategyLab.markets.read',
  method: 'GET',
  path: '/v1/markets/:coin',
  params: z.object({ coin: z.string() }),
  output: marketReplySchema,
});

export const LAB_CREATE_IDEA = defineProcedure({
  ...common,
  name: 'strategyLab.ideas.create',
  method: 'POST',
  path: '/v1/ideas',
  input: ideaRequestSchema,
  output: ideaReplySchema,
  samples: [
    { verdict: 'accept', input: { name: 'averages', coin: 'BTC', interval: '1h', from: '2026-06-01', to: '2026-12-01' } },
    { verdict: 'refuse', input: { name: 'averages', coin: 'BTC', interval: '2h', from: '2026-06-01', to: '2026-12-01' } },
  ],
});

export const LAB_IDEAS = defineProcedure({
  ...common,
  name: 'strategyLab.ideas.list',
  method: 'GET',
  path: '/v1/ideas',
  output: ideasReplySchema,
});

const ideaId = z.object({ ideaId: z.string() });

/** For good. A read would not do and there is nothing to send, so it is a POST with an empty body. */
export const LAB_DELETE_IDEA = defineProcedure({
  ...common,
  name: 'strategyLab.ideas.delete',
  method: 'POST',
  path: '/v1/ideas/:ideaId/delete',
  params: ideaId,
  input: z.strictObject({}),
  output: deletedIdeaReplySchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: { all: true } },
  ],
});

const TEST_INPUT = { strategyId: ID, money: '1000', costs: { venueFeeBps: '4.5', spreadBps: '1', slippageBps: '1', delayMs: 2000 } };

export const LAB_TRY = defineProcedure({
  ...common,
  name: 'strategyLab.tests.try',
  method: 'POST',
  path: '/v1/ideas/:ideaId/tests',
  params: ideaId,
  input: testRequestSchema,
  output: testReplySchema,
  samples: [
    { verdict: 'accept', input: TEST_INPUT },
    { verdict: 'refuse', input: { ...TEST_INPUT, money: 1000 } },
  ],
});

export const LAB_FINAL = defineProcedure({
  ...common,
  name: 'strategyLab.tests.final',
  method: 'POST',
  path: '/v1/ideas/:ideaId/final',
  params: ideaId,
  input: testRequestSchema,
  output: testReplySchema,
  samples: [
    { verdict: 'accept', input: TEST_INPUT },
    { verdict: 'refuse', input: { ...TEST_INPUT, costs: { venueFeeBps: 4.5 } } },
  ],
});

export const LAB_TESTS = defineProcedure({
  ...common,
  name: 'strategyLab.tests.list',
  method: 'GET',
  path: '/v1/ideas/:ideaId/tests',
  params: ideaId,
  output: testsReplySchema,
});

const testId = z.object({ testId: z.string() });

export const LAB_TEST = defineProcedure({
  ...common,
  name: 'strategyLab.tests.read',
  method: 'GET',
  path: '/v1/tests/:testId',
  params: testId,
  output: testReplySchema,
});

export const LAB_ELSEWHERE = defineProcedure({
  ...common,
  name: 'strategyLab.tests.elsewhere',
  method: 'POST',
  path: '/v1/tests/:testId/markets',
  params: testId,
  input: elsewhereRequestSchema,
  output: testReplySchema,
  samples: [
    { verdict: 'accept', input: { coin: 'ETH', costs: TEST_INPUT.costs } },
    { verdict: 'refuse', input: { coin: 'ETH' } },
  ],
});

export const LAB_MARKETS = defineProcedure({
  ...common,
  name: 'strategyLab.tests.markets',
  method: 'GET',
  path: '/v1/tests/:testId/markets',
  params: testId,
  output: marketsReplySchema,
});
