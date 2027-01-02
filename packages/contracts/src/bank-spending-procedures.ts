import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const cents = z.string().regex(/^-?(?:0|[1-9]\d{0,14})$/);
/** One payment out of Spending or into it. The same payment always has the same `id`, however far it is. */
export const spendingRowSchema = z.object({
  id: z.string().min(1).max(200),
  /** `bill`: to the practice biller. `bank`: a bank transfer, also one for a bill. `shop`: paid at a shop from its QRIS code. `arrival`: it came in by bank. `sale`: somebody paid at their shop. */
  kind: z.enum(['card', 'bill', 'bank', 'shop', 'arrival', 'sale']),
  atMs: z.string().regex(/^\d{1,15}$/),
  /** The shop or the payee, as the bank knows them. Of a sale: their own shop. Who paid isn't said. */
  name: z.string().nullable(),
  asset: z.string(),
  /** What it is about, in cents. */
  cents,
  /** The bank order's destination amount, independent of the cents charged to Spending. */
  currency: z.enum(['EUR', 'GBP', 'USD', 'IDR', 'AUD', 'CHF']).nullish(),
  minor: z
    .string()
    .regex(/^[1-9]\d{0,11}$/)
    .nullish(),
  /** How much of `cents` stays with us, where a shop was paid. Nothing: none of it. */
  ours: cents.nullish(),
  /** How much of what came back is for their first bill at that shop. None of `ours` goes back with it. */
  firstBack: cents.nullish(),
  /** A payment at a shop that came back, and not from the shop: they said that they paid another way, or the shop couldn't be paid. */
  undone: z.enum(['elsewhere', 'unpaid']).nullish(),
  /** How much of it left Spending. Below zero: it came in. */
  gone: cents,
  /** How much of it is held or set aside for it. That is still in Spending, and in its balance. */
  waits: cents,
  /** `cancelled`: somebody called it off before it left. `released`: the shop or the bank didn't take it. */
  stage: z.enum(['held', 'set_aside', 'on_way', 'paid', 'partly_returned', 'returned', 'released', 'cancelled', 'review']),
  /** The number of the invoice that it pays. */
  reference: z.string().nullable(),
  /** The day a bill is to go. Left out by a bank that is older than this field. */
  dueMs: z
    .string()
    .regex(/^\d{1,15}$/)
    .nullable()
    .optional(),
});
export type SpendingRow = z.infer<typeof spendingRowSchema>;

/** Everything that somebody paid from Spending or was paid into it by bank, the newest first. What they move between their own places isn't here. */
export const BANK_SPENDING_LIST = defineProcedure({
  service: 'svc-bank',
  module: 'bank',
  transport: 'trpc',
  refusals: {},
  name: 'bank.spending.list',
  kind: 'query',
  path: 'spending.list',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  /** `more`: there are older ones that aren't in it. */
  output: z.object({ rows: z.array(spendingRowSchema), more: z.boolean() }),
});
