import { ownsAll, workItemsOutputSchema, workItemsReplySchema, type WorkItemSource } from './home-work-items.js';
import { defineProcedure, NO_INPUT } from './procedure.js';

const ownAnswer =
  (source: WorkItemSource) =>
  (reply: unknown): boolean => {
    const parsed = workItemsOutputSchema.safeParse(reply);
    return parsed.success && ownsAll(source, parsed.data);
  };

const accept = (source: WorkItemSource) => ({
  contract: {
    says: `every row keeps the work-item rules (its kind's owner, a <kind>:<id> id, a link into ${source}'s own rooms without dot segments or escapes), one row per id, only ${source}'s kinds`,
    holds: ownAnswer(source),
  },
});

const base = {
  transport: 'trpc',
  kind: 'query',
  path: 'workItems.list',
  input: NO_INPUT,
  output: workItemsReplySchema,
  refusals: {},
} as const;

export const IDENTITY_WORK_ITEMS = defineProcedure({
  ...base,
  name: 'identity.workItems.list',
  service: 'svc-identity',
  module: 'identity',
  access: { caller: 'signedIn' },
  accept: accept('identity'),
  samples: [{ verdict: 'accept' }],
});

export const BANK_WORK_ITEMS = defineProcedure({
  ...base,
  name: 'bank.workItems.list',
  service: 'svc-bank',
  module: 'bank',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  accept: accept('bank'),
  samples: [{ verdict: 'accept' }],
});

export const PAY_WORK_ITEMS = defineProcedure({
  ...base,
  name: 'pay.workItems.list',
  service: 'svc-pay',
  module: 'pay',
  access: { caller: 'signedIn' },
  accept: accept('pay'),
  samples: [{ verdict: 'accept' }],
});

export const TRADE_WORK_ITEMS = defineProcedure({
  ...base,
  name: 'trade.workItems.list',
  service: 'svc-trade',
  module: 'trade',
  access: { caller: 'signedIn' },
  refusals: { 'trade.margin_use_levels_unset': 'SERVICE_UNAVAILABLE', 'trade.margin_use_unread': 'SERVICE_UNAVAILABLE' },
  accept: accept('trade'),
  samples: [{ verdict: 'accept' }],
});

export const WORK_ITEMS_RECORDS = {
  identity: IDENTITY_WORK_ITEMS,
  bank: BANK_WORK_ITEMS,
  pay: PAY_WORK_ITEMS,
  trade: TRADE_WORK_ITEMS,
} as const satisfies Record<WorkItemSource, unknown>;
