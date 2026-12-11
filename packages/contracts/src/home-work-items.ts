import { z } from 'zod';

export const WORK_LIST_CAP_UNSET = 'home.work_list_cap_unset' as const;
export const WORK_LIST_ORDER_UNSET = 'home.work_list_order_unset' as const;
export const SEARCH_RESULT_CAP_UNSET = 'home.search_result_cap_unset' as const;
export const NOTICE_STRIP_LIMIT_UNSET = 'home.notice_strip_limit_unset' as const;
export const RECENT_ACTIVITY_LIMIT_UNSET = 'home.recent_activity_limit_unset' as const;
export const BANK_MARGIN_WARNING_UNSET = 'bank.margin_warning_unset' as const;

export const WORK_ITEM_SOURCES = {
  verification: 'identity',
  new_device: 'identity',
  margin_health: 'bank',
  loan_payment_due: 'bank',
  card_frozen: 'bank',
  payout_waiting: 'pay',
  margin_use: 'trade',
} as const;
export type WorkItemKind = keyof typeof WORK_ITEM_SOURCES;
export type WorkItemSource = (typeof WORK_ITEM_SOURCES)[WorkItemKind];
export const workItemKindSchema = z.enum(Object.keys(WORK_ITEM_SOURCES) as [WorkItemKind, ...WorkItemKind[]]);
const SOURCES = [...new Set(Object.values(WORK_ITEM_SOURCES))] as [WorkItemSource, ...WorkItemSource[]];
export const workItemSourceSchema = z.enum(SOURCES);

export const WORK_ITEM_ROOMS: Record<WorkItemSource, readonly string[]> = {
  identity: ['/verification', '/uc/'],
  bank: ['/bank'],
  pay: ['/pay'],
  trade: ['/trade'],
};
const inRoom = (source: WorkItemSource, link: string): boolean =>
  WORK_ITEM_ROOMS[source].some(
    (room) => link === room || link.startsWith(room.endsWith('/') ? room : `${room}/`) || link.startsWith(`${room}?`),
  );

const decimal = z
  .string()
  .max(80)
  .regex(/^\d+(\.\d+)?$/, 'decimal string');

const code = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[a-z][a-z0-9]*([._][a-z0-9]+)*$/, 'code, not a sentence');

const roomLinkShape = z
  .string()
  .min(1)
  .max(512)
  .regex(/^\/(?:[^\\\s/][^\\\s]*)?$/, 'customer room path');
const roomLink = roomLinkShape.refine((link) => {
  const path = link.split(/[?#]/)[0] ?? '';
  return !path.includes('%') && !path.split('/').some((segment) => segment === '.' || segment === '..');
}, 'customer room path without dot segments or escapes');

export const workItemFieldsSchema = z
  .object({
    id: z.string().min(1).max(200),
    kind: workItemKindSchema,
    source: workItemSourceSchema,
    severity: z.enum(['action', 'warning', 'info']),
    titleKey: code,
    link: roomLink,
    dueAt: z.string().datetime({ offset: true }).optional(),
    amount: z.object({ value: decimal, asset: z.string().min(1).max(32) }).optional(),
    ratio: decimal.optional(),
    reasonCode: code.optional(),
  })
  .strict();

export function workItemRules(item: z.infer<typeof workItemFieldsSchema>, ctx: z.RefinementCtx): void {
  if (WORK_ITEM_SOURCES[item.kind] !== item.source)
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['source'], message: 'kind answered by a service that does not own it' });
  if (!item.id.startsWith(`${item.kind}:`) || item.id.length === item.kind.length + 1)
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['id'], message: 'id is <kind>:<record id>' });
  if (!inRoom(item.source, item.link))
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['link'], message: 'link leaves the owner’s own rooms' });
}

export const workItemSchema = workItemFieldsSchema.superRefine(workItemRules);
export type WorkItem = z.infer<typeof workItemSchema>;

export const workItemsOutputSchema = z.object({
  items: z
    .array(workItemSchema)
    .max(100)
    .refine((items) => new Set(items.map((item) => item.id)).size === items.length, 'one row per item id'),
});
export type WorkItemsOutput = z.infer<typeof workItemsOutputSchema>;

export const workItemsReplySchema = z.object({ items: z.array(workItemFieldsSchema.extend({ link: roomLinkShape })).max(100) });

export function ownsAll(source: WorkItemSource, output: WorkItemsOutput): boolean {
  return output.items.every((item) => item.source === source);
}

export const homeConfigOutputSchema = z.object({
  workListCap: z.number().int().min(1).max(50).nullable(),
  workListOrder: z
    .array(workItemKindSchema)
    .min(1)
    .refine((kinds) => new Set(kinds).size === kinds.length, 'each kind once')
    .nullable(),
  searchResultCap: z.number().int().min(1).max(20).nullable(),
  noticeStripLimit: z.number().int().min(1).max(10).nullable().default(null),
  recentActivityLimit: z.number().int().min(1).max(20).nullable().default(null),
  revision: z.number().int().nonnegative(),
});
export type HomeConfig = z.infer<typeof homeConfigOutputSchema>;

export const homeConfigReplySchema = homeConfigOutputSchema.extend({ workListOrder: z.array(workItemKindSchema).min(1).nullable() });
export const eachWorkKindOnce = (reply: unknown): boolean => {
  const order = homeConfigReplySchema.safeParse(reply).data?.workListOrder;
  return order !== undefined && (order === null || new Set(order).size === order.length);
};
