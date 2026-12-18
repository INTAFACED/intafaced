import { z } from 'zod';

export const ACTIVITY_KINDS = [
  'deposit',
  'welcome_funds',
  'transfer_in',
  'transfer_out',
  'trade',
  'convert',
  'fee',
  'payment',
  'withdrawal',
  'space_move',
  'earn',
  'staking',
  'reward',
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
