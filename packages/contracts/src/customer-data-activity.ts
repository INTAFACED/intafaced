/**
 * What the customer app's `data/activity.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

export const ACTIVITY_KINDS = [
  'deposit',
  'welcome_funds',
  'transfer_in',
  'transfer_out',
  'trade',
  // A Convert's fill (svc-bank `convert`). An older server files it under `trade`.
  'convert',
  'fee',
  'payment',
  'withdrawal',
  'space_move',
  // Savings in and out of Earn, staking, and rewards paid (svc-bank `bank.activity.list`).
  'earn',
  'staking',
  'reward',
  // Order holds (and amends) and releases. An older server files them under `other`.
  'order_hold',
  'order_release',
  'other',
] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];
export const KNOWN = new Set<string>(ACTIVITY_KINDS);
const isActivityKind = (kind: string): kind is ActivityKind => KNOWN.has(kind);
export const itemSchema = z
  .object({
    id: z.string(),
    kind: z.string().transform((kind): ActivityKind => (isActivityKind(kind) ? kind : 'other')),
    direction: z.enum(['in', 'out']),
    asset: z.string(),
    amount: z.string(),
    postedAt: z.string(),
    txId: z.string(),
    counterparty: z
      .object({ handle: z.string() })
      .nullish()
      .transform((value) => value ?? null),
    spaceName: z
      .string()
      .nullish()
      .transform((value) => value ?? null),
    orderId: z
      .string()
      .nullish()
      .transform((value) => (value ? value : undefined)),
    purchase: z
      .literal(true)
      .nullish()
      .transform((value) => (value === true ? (true as const) : undefined)),
    // The bank names the payment's own note `note`; it is a different thing from the customer's private note.
    note: z
      .string()
      .nullish()
      .transform((value) => (value ? value : undefined)),
    privateNote: z
      .string()
      .nullish()
      .transform((value) => (value ? value : undefined)),
    reportDescription: z
      .string()
      .nullish()
      .transform((value) => (value ? value : undefined)),
    address: z
      .string()
      .nullish()
      .transform((value) => (value ? value : undefined)),
    heldAt: z
      .object({ label: z.string().min(1) })
      .nullish()
      .transform((value) => (value ? { label: value.label } : undefined)),
    fees: z
      .object({ fee: z.string().nullable(), networkFee: z.string().nullable() })
      .nullish()
      .transform((value) => (value ? { fee: value.fee, networkFee: value.networkFee } : undefined)),
  })
  .transform(({ note, ...item }) => (note ? { ...item, paymentNote: note } : item));
export const pageShape = z.object({ items: z.array(itemSchema), nextCursor: z.string().nullable() });
