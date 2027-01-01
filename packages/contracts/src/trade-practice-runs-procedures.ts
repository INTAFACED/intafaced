import { z } from 'zod';
import { defineProcedure, type Refusals } from './procedure.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;
const READ = { caller: 'scope', scope: 'trade:read', check: 'venueTradeClear' } as const;
const WRITE = { caller: 'scope', scope: 'trade:write', check: 'venueTradeClear' } as const;
/** Another account begins its own day, also when today's loss limit was reached on this one: only the person changes accounts. */
const OWN_HAND = { ...WRITE, keys: 'never' } as const;

const owner = z.string().max(64);
const amount = z.string();
const turn = z.string().max(60);

/** Why the account that stands here isn't left, or why what was asked for can't be had. */
export const PRACTICE_RUNS_REFUSALS = [
  /** A position is open or an order waits. */
  'still_open',
  /** Money is on its way to the account or from it, or an hour of funding isn't paid yet. */
  'money_on_its_way',
  /** Something borrowed on it isn't paid back. */
  'still_owed',
  /** Something of theirs still trades by itself: a stop we watch, an order in parts, a recurring buy or an agent. It would go on, on the next account. */
  'still_working',
  'not_an_amount',
  'not_kept',
] as const;

/** Of several accounts. Null: a price for it is missing. */
const together = { worth: amount.nullable(), made: amount.nullable(), open: z.number().int() };

const run = {
  /** The play-money exchange's own name of the account, as `accountCopy.get` says it in `stands`. */
  run: z.string(),
  startedAt: z.string(),
  /** What it was given when it opened. Null: a copy of a public account, which began with what that one had. */
  start: amount.nullable(),
  /** Its dollars, with what its open positions would bring now. Its coins are not in it. Null: a price for that is missing. */
  worth: amount.nullable(),
  /** What it was given on top since then, while it went on. */
  added: amount,
  /** What trading made, fees and funding included. What it was given, and money that came in or went out, is not in it. */
  made: amount.nullable(),
  coins: z.array(z.object({ coin: z.string(), size: amount })),
  /** How many positions are open on it. They stand still while it is kept. */
  open: z.number().int(),
  /**
   * The accounts beside this one, where strategies trade. `worth`, `made` and `open` above leave them out, so whoever shows a total shows `whole`, or
   * says this part beside it. Null: there is nothing on them.
   */
  strategies: z
    .object({ accounts: z.number().int(), ...together, whole: z.object(together) })
    .nullable()
    .default(null),
};

/** Somebody's play-money accounts: the one that stands here now, and those from before, each whole. No dollar goes from one to another. */
export const practiceRunsViewSchema = z.object({
  stands: z.string(),
  /** Which account stands here and since when. A press names it, so two presses or two tabs are one. */
  turn: z.string(),
  now: z.object(run),
  /** The one kept last first. */
  kept: z.array(z.object({ ...run, keptAt: z.string() })),
  /** What a fresh one may begin with, in whole dollars. */
  least: amount,
  most: amount,
  /** More dollars for the account that stands here, while it goes on. `nth` is how many times it got some, and a press names it. */
  add: z.object({ nth: z.number().int(), least: amount, most: amount }),
  /** Why the account can't be left right now. Null: it can. */
  holds: z.enum(['still_open', 'money_on_its_way', 'still_owed', 'still_working']).nullable(),
  /** Why what was asked for just now wasn't done. */
  refused: z.enum(PRACTICE_RUNS_REFUSALS).nullable(),
});

const refusals: Refusals = Object.freeze({
  'trade.practice_runs_unavailable': 'SERVICE_UNAVAILABLE',
  'trade.practice_runs_request_invalid': 'BAD_REQUEST',
});

const OWNER = '0x1111111111111111111111111111111111111111';

export const PRACTICE_RUNS_GET = defineProcedure({
  ...base,
  name: 'trade.practiceRuns.get',
  kind: 'query',
  path: 'practiceRuns.get',
  access: READ,
  refusals,
  input: z.object({ owner }),
  output: practiceRunsViewSchema,
  samples: [
    { verdict: 'accept', input: { owner: OWNER } },
    { verdict: 'refuse', input: {} },
  ],
});

/**
 * Opens a fresh play-money account in the place of the one that stands here, which is kept. `turn` is the key: once that turn is over the same call
 * does nothing and says what stands here now. Only a play-money exchange has it; every other one answers that it isn't there.
 */
export const PRACTICE_RUNS_START = defineProcedure({
  ...base,
  name: 'trade.practiceRuns.start',
  kind: 'mutation',
  path: 'practiceRuns.start',
  access: OWN_HAND,
  refusals,
  input: z.object({ owner, turn, start: z.string().regex(/^[1-9]\d{0,11}$/) }),
  output: practiceRunsViewSchema,
  samples: [
    { verdict: 'accept', input: { owner: OWNER, turn: '7-1766570000000', start: '10000' } },
    { verdict: 'refuse', input: { owner: OWNER, turn: '7-1766570000000', start: '10000.5' } },
    { verdict: 'refuse', input: { owner: OWNER, start: '10000' } },
  ],
});

/**
 * More dollars for the account that stands here. Everything on it goes on, and they count as money that came in, never as profit. `turn` and `nth` are the
 * key: two presses that saw the same account give it once.
 */
export const PRACTICE_RUNS_ADD = defineProcedure({
  ...base,
  name: 'trade.practiceRuns.add',
  kind: 'mutation',
  path: 'practiceRuns.add',
  access: OWN_HAND,
  refusals,
  input: z.object({ owner, turn, nth: z.number().int().min(0), dollars: z.string().regex(/^[1-9]\d{0,11}$/) }),
  output: practiceRunsViewSchema,
  samples: [
    { verdict: 'accept', input: { owner: OWNER, turn: '7-1766570000000', nth: 0, dollars: '5000' } },
    { verdict: 'refuse', input: { owner: OWNER, turn: '7-1766570000000', dollars: '5000' } },
    { verdict: 'refuse', input: { owner: OWNER, turn: '7-1766570000000', nth: 0, dollars: '-5000' } },
  ],
});

/** Brings a kept account back as it was, and keeps the one that stood here. */
export const PRACTICE_RUNS_BACK = defineProcedure({
  ...base,
  name: 'trade.practiceRuns.back',
  kind: 'mutation',
  path: 'practiceRuns.back',
  access: OWN_HAND,
  refusals,
  input: z.object({ owner, turn, run: z.string().max(20) }),
  output: practiceRunsViewSchema,
  samples: [
    { verdict: 'accept', input: { owner: OWNER, turn: '8-1766570000001', run: '7' } },
    { verdict: 'refuse', input: { owner: OWNER, run: '7' } },
  ],
});
