import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;

/** Dollars in whole cents: what a statement says, digit by digit. */
const cents = z.string().regex(/^-?(0|[1-9]\d{0,14})(\.\d{1,2})?$/);
const exact = z.string().regex(/^-?\d{1,20}(\.\d{1,18})?$/);
const at = z.string().datetime();

/**
 * What the figure of a moment was counted with, so that every later count of the same moment comes to it again, however little is left to read of that
 * time: `made`, what trading had made until then on the exchange's own scale, and `prices`, what each coin cost.
 */
const countedWith = {
  made: exact,
  prices: z.array(z.object({ asset: z.string().min(1).max(80), price: exact }).strict()).max(400),
  /**
   * Coins that lay there and that no list ever saw come: how many, and at what price they counted in that figure. What their price did after it is theirs,
   * and only more or fewer of them is news of the past. Left out: none, or a figure from before this was kept.
   */
  unseen: z
    .array(z.object({ asset: z.string().min(1).max(80), amount: exact, price: exact }).strict())
    .max(400)
    .optional(),
};

/** With what the first month begins. */
export const monthsOpeningSchema = z.object({ at, value: cents, ...countedWith }).strict();
export type MonthsOpening = z.infer<typeof monthsOpeningSchema>;

/**
 * The statement of a month that is over, as it was first told. It is a paper that was handed out and never a balance: nothing is paid or allowed by
 * it. `corrected`: what a later count found of the time before `from`; it stands in the month in which it was found.
 */
export const keptMonthSchema = z
  .object({
    id: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
    from: at,
    to: at,
    start: cents,
    in: cents,
    out: cents,
    apart: cents,
    trading: cents,
    coins: cents,
    /** What savings made. Left out: nothing. */
    savings: cents.optional(),
    funding: cents,
    fees: cents,
    corrected: cents,
    end: cents,
    /** At `to`. */
    ...countedWith,
    note: z.string().max(600).nullable(),
  })
  .strict();
export type KeptMonth = z.infer<typeof keptMonthSchema>;

/** The oldest first. Each month begins with the end of the one before it, and the first one with the opening. */
export const keptMonthsSchema = z.object({ opening: monthsOpeningSchema.nullable(), months: z.array(keptMonthSchema).max(600) }).strict();
export type KeptMonths = z.infer<typeof keptMonthsSchema>;

/** Which of the person's accounts, as the app tells them apart. Only this person ever reads what is kept under it. */
const account = z.string().min(1).max(160);

const OPENING = { at: '2026-10-03T09:12:00.000Z', value: '0', made: '0', prices: [] };
const OCTOBER = {
  id: '2026-10',
  from: '2026-10-03T09:12:00.000Z',
  to: '2026-11-01T00:00:00.000Z',
  start: '0',
  in: '1000',
  out: '-50',
  apart: '0',
  trading: '20.5',
  coins: '0',
  funding: '-0.4',
  fees: '-1.1',
  corrected: '0',
  end: '969',
  made: '19.004',
  prices: [{ asset: 'HYPE', price: '41.207' }],
  note: null,
};

export const KEPT_MONTHS_LIST = defineProcedure({
  ...base,
  name: 'trade.keptMonths.list',
  kind: 'query',
  path: 'keptMonths.list',
  access: { caller: 'scope', scope: 'trade:read' },
  refusals: {},
  input: z.object({ account }).strict(),
  output: keptMonthsSchema,
  samples: [
    { verdict: 'accept', input: { account: '0x1111111111111111111111111111111111111111' } },
    { verdict: 'refuse', input: { account: '' } },
  ],
});

/** Keeps the months that are over and aren't kept yet. What is kept is never written again: the answer is what stands, whoever told it first. */
export const KEPT_MONTHS_KEEP = defineProcedure({
  ...base,
  name: 'trade.keptMonths.keep',
  kind: 'mutation',
  path: 'keptMonths.keep',
  access: { caller: 'scope', scope: 'trade:write' },
  refusals: { 'trade.month_not_over': 'BAD_REQUEST', 'trade.month_does_not_add_up': 'BAD_REQUEST' },
  input: z.object({ account, opening: monthsOpeningSchema, months: z.array(keptMonthSchema).max(24) }).strict(),
  output: keptMonthsSchema,
  samples: [
    { verdict: 'accept', input: { account: '0x1111111111111111111111111111111111111111', opening: OPENING, months: [OCTOBER] } },
    { verdict: 'refuse', input: { account: 'a', opening: OPENING, months: [{ ...OCTOBER, end: '969.001' }] } },
    { verdict: 'refuse', input: { account: 'a', opening: OPENING, months: [{ ...OCTOBER, id: '2026-13' }] } },
  ],
});
