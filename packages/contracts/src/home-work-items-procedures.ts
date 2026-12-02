import { ownsAll, workItemsOutputSchema, workItemsReplySchema, type WorkItemSource } from './home-work-items.js';
import { defineProcedure, NO_INPUT } from './procedure.js';

/**
 * `workItems.list`, one record per owner of the Home work list (HM-dashboard-03): each owning service mounts its own, and
 * Home calls each through `api.call(RECORD, …)`. An answer that breaks the contract's rules, or holds another owner's kind,
 * is refused as a whole (a row another owner should answer for is never shown on this one's word).
 */

/** True when the answer holds the contract's rules and only `source`'s kinds. */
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

const base = { transport: 'trpc', kind: 'query', path: 'workItems.list', input: NO_INPUT, output: workItemsReplySchema } as const;

/** svc-identity's items: `verification` and `new_device`. An API key or a sub-account has no Home of its own. */
export const IDENTITY_WORK_ITEMS = defineProcedure({
  ...base,
  name: 'identity.workItems.list',
  service: 'svc-identity',
  module: 'identity',
  access: { caller: 'signedIn' },
  refusals: {},
  accept: accept('identity'),
  samples: [{ verdict: 'accept' }],
});

/** svc-bank's items: `margin_health`, `loan_payment_due` and `card_frozen`. */
export const BANK_WORK_ITEMS = defineProcedure({
  ...base,
  name: 'bank.workItems.list',
  service: 'svc-bank',
  module: 'bank',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  accept: accept('bank'),
  samples: [{ verdict: 'accept' }],
});

/** svc-pay's items: `payout_waiting`. */
export const PAY_WORK_ITEMS = defineProcedure({
  ...base,
  name: 'pay.workItems.list',
  service: 'svc-pay',
  module: 'pay',
  access: { caller: 'signedIn' },
  refusals: {},
  accept: accept('pay'),
  samples: [{ verdict: 'accept' }],
});

/**
 * svc-trade's items: `margin_use`, a linked venue account past the owner's lowest margin-use level (#12388). Blank
 * owner levels refuse `trade.margin_use_levels_unset`.
 */
export const TRADE_WORK_ITEMS = defineProcedure({
  ...base,
  name: 'trade.workItems.list',
  service: 'svc-trade',
  module: 'trade',
  access: { caller: 'signedIn' },
  refusals: { 'trade.margin_use_levels_unset': 'SERVICE_UNAVAILABLE' },
  accept: accept('trade'),
  samples: [{ verdict: 'accept' }],
});

/** Each owner's record, by the owner Home names it by. */
export const WORK_ITEMS_RECORDS = {
  identity: IDENTITY_WORK_ITEMS,
  bank: BANK_WORK_ITEMS,
  pay: PAY_WORK_ITEMS,
  trade: TRADE_WORK_ITEMS,
} as const satisfies Record<WorkItemSource, unknown>;
