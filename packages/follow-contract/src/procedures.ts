import { z } from 'zod';
import { defineProcedure } from '@intafaced/contracts/procedure';
import { answerSchema, besideAskedSchema, besideSchema, followSchema, lookRequestSchema, lookSchema } from './schemas.js';

const service = 'svc-follow';
/** The person that the front door says is signed in. Nobody else can find out that a look exists. */
const access = { caller: 'signedIn', check: 'the statement of the front door about who is signed in' } as const;
const SIGN_IN = { 'follow.sign_in': 'UNAUTHORIZED' } as const;
const INVALID = { 'follow.input_invalid': 'BAD_REQUEST' } as const;
const id = z.object({ id: z.string() });
/** Made up. */
const ADDRESS = `0x${'12345678'.repeat(5)}`;

/**
 * Asks what following a trader would have left. The first time their trades have to be read, which takes some minutes: the answer to this call is
 * then `reading`, and `follow.looks.read` tells the rest. The same question again gives the same look. It sends no order and moves no money.
 */
export const LOOK_CREATE = defineProcedure({
  name: 'follow.looks.create',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/looks',
  access,
  refusals: {
    ...SIGN_IN,
    ...INVALID,
    /** The owner has not said what the app takes for a trade, and an answer without it would be too good. */
    'follow.app_fee_unset': 'PRECONDITION_FAILED',
    /** Nobody has said where past trades are read here. */
    'follow.source_unset': 'PRECONDITION_FAILED',
    'follow.too_many_requests': 'TOO_MANY_REQUESTS',
  },
  input: lookRequestSchema,
  checks: {
    within_limits: {
      at: ['money', 'share', 'mostLeverage', 'mostPerMarket', 'mostLoss', 'stop'].map((name) => `input.terms.${name}`),
      says: 'each of these has a least and a most: 10 to 1000000, 0.01 to 10, 0.1 to 50, 0.01 to 50, 0.01 to 1 and 0.01 to 0.75',
    },
  },
  output: lookSchema,
  samples: [
    { verdict: 'accept', input: { address: ADDRESS } },
    { verdict: 'accept', input: { address: ADDRESS, terms: { money: '2500', days: 30, delaySeconds: 60, atStart: 'join' } } },
    { verdict: 'accept', input: { address: ADDRESS, terms: { stop: '0.1' } } },
    { verdict: 'refuse', by: 'within_limits', input: { address: ADDRESS, terms: { stop: '0.76' } } },
    { verdict: 'refuse', input: { address: '0x1234' } },
    { verdict: 'refuse', input: { address: ADDRESS, terms: { money: 1000 } } },
    { verdict: 'refuse', by: 'within_limits', input: { address: ADDRESS, terms: { money: '5' } } },
  ],
});

export const LOOKS_LIST = defineProcedure({
  name: 'follow.looks.list',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/looks',
  access,
  refusals: SIGN_IN,
  /** The newest first, without the long parts of their answers: at most fifty. */
  output: z.object({
    looks: z.array(
      lookSchema.omit({ answer: true }).extend({
        says: z.string().nullable(),
        /** `few`: it rests on so few finished trades that it may be luck, and a gain is no news then. */
        short: answerSchema
          .pick({ verdict: true, money: true, between: true })
          .extend({ cannot: answerSchema.shape.cannot.optional(), few: z.boolean() })
          .nullable(),
      }),
    ),
  }),
});

export const LOOK_READ = defineProcedure({
  name: 'follow.looks.read',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/looks/:id',
  params: id,
  access,
  refusals: { ...SIGN_IN, 'follow.look_not_found': 'NOT_FOUND' },
  output: lookSchema,
});

/**
 * Traders drawn by lot among those who can be followed, and what following each would have left. Nobody is chosen or put in order by how it went, and
 * those that lost stand among them in the share they really have. `follow.looks.read` tells all of each one.
 */
export const DRAWN_LIST = defineProcedure({
  name: 'follow.drawn.list',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/drawn',
  access,
  refusals: SIGN_IN,
  output: z.object({
    /** So many were drawn from everybody, until `of` of them could be followed and judged. */
    from: z.number().int().min(0),
    /** `looks` holds those whose answer is there already, in the order of the lot. */
    of: z.number().int().min(0),
    looks: z.array(
      lookSchema.pick({ id: true, address: true, readAt: true }).extend({
        ...answerSchema.pick({ verdict: true, cannot: true, money: true, between: true, atTheirs: true, later: true }).shape,
        /** What they made themselves, as in the answer. Null: the exchange doesn't say. */
        made: answerSchema.shape.trader.shape.made,
        /** So few finished trades that a gain may just as well be luck. */
        few: z.boolean(),
      }),
    ),
  }),
});

/** Deletes every look at this trader and all that was read about them for this person. */
export const LOOK_FORGET = defineProcedure({
  name: 'follow.looks.forget',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/looks/:id/forget',
  params: id,
  access,
  refusals: { ...SIGN_IN, ...INVALID, 'follow.look_not_found': 'NOT_FOUND' },
  output: z.object({ forgotten: z.number().int().positive() }),
});

const FOLLOW = '0b0e7d52-7c0f-4d0e-9d2f-1f6f3c1f9a11';
/**
 * Writes down whom somebody wants to follow, by which answer, and what they said yes to. It sends no order and moves no money: a run with limits in
 * svc-trade trades, and only once its person has signed for it. `id` is chosen by whoever asks, so the same call made again changes nothing.
 */
export const FOLLOW_MAKE = defineProcedure({
  name: 'follow.follows.make',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/follows',
  access,
  refusals: {
    ...SIGN_IN,
    ...INVALID,
    'follow.look_not_found': 'NOT_FOUND',
    /** The answer isn't there yet, or could not be found. */
    'follow.look_not_ready': 'CONFLICT',
    /** They said yes to another answer than the one that stands there. */
    'follow.yes_differs': 'CONFLICT',
    /** A vault, a trading key, an account nobody used, or one that trades faster than anybody can copy. */
    'follow.cannot_follow': 'CONFLICT',
    'follow.follow_differs': 'CONFLICT',
    'follow.too_many_follows': 'TOO_MANY_REQUESTS',
  },
  input: z.strictObject({
    id: z.string().uuid(),
    lookId: z.string().uuid(),
    /** What they were shown. A loss, luck or "nobody can say" is said yes to by its name. */
    yes: z.strictObject({ verdict: answerSchema.shape.verdict, few: z.boolean() }),
  }),
  output: followSchema,
  samples: [
    { verdict: 'accept', input: { id: FOLLOW, lookId: FOLLOW, yes: { verdict: 'less', few: false } } },
    { verdict: 'refuse', input: { id: FOLLOW, lookId: FOLLOW } },
    { verdict: 'refuse', input: { id: FOLLOW, lookId: FOLLOW, yes: { verdict: 'fine', few: false } } },
  ],
});

/** One they follow or followed: what the trader did since, and what the copy should hold after each trade. */
export const FOLLOW_GET = defineProcedure({
  name: 'follow.follows.read',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/follows/:id',
  params: id,
  access,
  refusals: { ...SIGN_IN, 'follow.follow_not_found': 'NOT_FOUND' },
  output: followSchema,
});

/**
 * What the page would have said about the same days, beside what the copy did, with a reason for each part of the difference. Whoever asks brings what
 * svc-trade told them of their own copy; it is kept nowhere.
 */
export const FOLLOW_BESIDE = defineProcedure({
  name: 'follow.follows.beside',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/follows/:id/beside',
  params: id,
  access,
  refusals: { ...SIGN_IN, ...INVALID, 'follow.follow_not_found': 'NOT_FOUND' },
  input: besideAskedSchema,
  output: besideSchema,
  samples: [
    { verdict: 'accept', input: { money: '1000', orders: [], funding: [], unsent: [] } },
    { verdict: 'refuse', input: { money: 1000, orders: [], funding: [], unsent: [] } },
    { verdict: 'refuse', input: { orders: [], funding: [], unsent: [] } },
  ],
});
