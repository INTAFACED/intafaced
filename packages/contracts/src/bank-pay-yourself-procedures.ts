import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { amountString } from './bank-earn-procedures.js';
import { assetIdSchema } from './asset-id.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc', refusals: {} } as const;

export const moveView = z.object({
  id: z.string(),
  moveKey: z.string(),
  source: z.enum(['manual', 'rule']),
  assetId: assetIdSchema,
  amount: z.string(),
  status: z.enum(['prepared', 'sent', 'skipped']),
  owner: z.string().nullable(),
  venueNonce: z.string().nullable(),
  windowFrom: z.string().nullable(),
  windowTo: z.string().nullable(),
  preparedAt: z.string(),
  sentAt: z.string().nullable(),
});

export const creditView = z.object({
  key: z.string(),
  txHash: z.string(),
  amount: z.string(),
  from: z.string(),
  status: z.enum(['pending', 'available']),
  held: z.boolean(),
  confirmations: z.number().int(),
  required: z.number().int(),
  seenAt: z.string(),
  availableAt: z.string().nullable(),
});

export const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const;

export const ruleView = z.object({
  id: z.string(),
  weekday: z.enum(WEEKDAYS),
  assetId: assetIdSchema,
  cap: z.string(),
  earningOwner: z.string().nullable().optional(),
  earnings: z.enum(['legacy', 'fixed', 'share', 'paused']).optional(),
  rewardedHigh: z.string().optional(),
  lastRunAt: z.string().nullable(),
  nextRunAt: z.string(),
});

const datedBill = z.object({
  pause: z.string().optional(),
  bankRouted: z.boolean().optional(),
  releaseFrozen: z.boolean().optional(),
  id: z.string(),
  name: z.string(),
  amount: z.string(),
  dueAt: z.string(),
  stage: z.enum(['waiting', 'checking', 'cancelling', 'reserved', 'paid', 'cancelled']),
  receipt: z.string().nullable(),
  /** Why it still waits although the money is there: today's allowance is used up, tomorrow it is set aside. */
  why: z.literal('day').optional(),
  wait: z
    .object({
      reason: z.enum(['day', 'firstDay', 'turn', 'spending', 'frozen', 'bank', 'sent', 'checking']),
      fromMs: z.string().optional(),
      limit: z.enum(['1000', '5000']).optional(),
    })
    .optional(),
  /** A larger bill to somebody never paid before leaves later than its day: a day after it was set up. */
  leavesAt: z.string().optional(),
});
export const payYourselfSummaryView = z.object({
  payIn: z.union([
    z.object({
      label: z.literal('TEST'),
      chainId: z.number().int(),
      token: z.string(),
      tokenDecimals: z.number().int(),
      address: z.string(),
      asset: z.string(),
      confirmations: z.number().int(),
    }),
    z.object({ unset: z.string() }),
  ]),
  partnerFee: z.string().nullable(),
  realised: z.union([
    z.object({ since: z.string(), asOf: z.string(), amount: z.string(), owner: z.string().nullable() }),
    z.object({ unread: z.string() }),
  ]),
  moves: z.array(moveView),
  credits: z.array(creditView),
  rule: ruleView.nullable(),
  weekly: z.boolean().optional(),
  /** Where a payday goes: with one press into the own wallet, or to Spending. Left out by an older service: to Spending. */
  paydayTo: z.enum(['wallet', 'spending']).optional(),
  /** Where a person's dollars lie. In the wallet: Spending takes nothing in, and is there only as long as something lies in it. Left out: in Spending. */
  dollarsIn: z.enum(['wallet', 'spending']).optional(),
  paydayUnread: z.boolean().optional(),
  /** What they could be paid for this week now, before its day, fee included. "0": this week made nothing new yet. Null: nothing to offer. */
  early: z.object({ amount: z.string() }).nullable().optional(),
  paydayWallets: z.array(z.string()).optional(),
  bills: z.array(datedBill).optional(),
});

export const BANK_PAY_YOURSELF_SUMMARY = defineProcedure({
  ...base,
  name: 'bank.payYourself.summary',
  kind: 'query',
  path: 'payYourself.summary',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  output: payYourselfSummaryView,
});

export const BANK_PAY_YOURSELF_RECORD = defineProcedure({
  ...base,
  name: 'bank.payYourself.record',
  kind: 'mutation',
  path: 'payYourself.record',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  input: z
    .object({
      moveKey: z.string().min(8).max(160),
      owner: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
      nonce: z.string().min(1).max(80),
      amount: amountString,
    })
    .strict(),
  output: moveView,
  samples: [
    { verdict: 'accept', input: { moveKey: 'ethereum', owner: '0x1111111111111111111111111111111111111111', nonce: 'USDC', amount: '1' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_PAY_YOURSELF_SET_RULE = defineProcedure({
  ...base,
  name: 'bank.payYourself.setRule',
  kind: 'mutation',
  path: 'payYourself.setRule',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  input: z
    .object({
      weekday: z.enum(WEEKDAYS),
      cap: amountString,
      skip: z.string().min(8).max(160).optional(),
      /** Prepares this week's payday at once. Changes nothing of the rule, and everything else here has to be the rule as it is. */
      now: z.literal('week').optional(),
      earnings: z.enum(['fixed', 'share', 'paused']).optional(),
      owner: z
        .string()
        .regex(/^0x[0-9a-fA-F]{40}$/)
        .optional(),
    })
    .strict(),
  output: ruleView,
  samples: [
    { verdict: 'accept', input: { weekday: 'monday', cap: '1' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_PAY_YOURSELF_BILL = defineProcedure({
  ...base,
  name: 'bank.payYourself.bill',
  kind: 'mutation',
  path: 'payYourself.bill',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  input: z
    .object({
      action: z.enum(['reserve', 'cancel', 'resume', 'release', 'preview']),
      pause: z.string().min(1).max(40).optional(),
      account: z.string().min(1).max(36).optional(),
      id: z.string().min(1).max(36),
      name: z.string().min(1).max(60),
      amount: amountString,
      dueAt: z.string().min(1).max(40),
    })
    .strict(),
  output: datedBill,
  samples: [
    {
      verdict: 'accept',
      input: { action: 'reserve', id: '11000000-0000-4000-8000-000000000000', name: 'Rent', amount: '120', dueAt: '2027-01-07T00:00:00Z' },
    },
    { verdict: 'refuse', input: 42 },
  ],
});
