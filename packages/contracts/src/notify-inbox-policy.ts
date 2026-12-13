import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';

export const NOTIFY_INBOX_POLICY = defineProcedure({
  name: 'notify.inboxPolicy',
  service: 'svc-notify',
  module: 'notify',
  transport: 'trpc',
  kind: 'query',
  path: 'notify.inboxPolicy',
  access: { caller: 'public' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({
    pageSize: z.number().int().positive().nullable(),
    pageSizeUnsetCode: z.literal('notify.list_limit_unset').nullable(),
    unreadCap: z.number().int().positive().nullable(),
    unreadCapUnsetCode: z.literal('notify.unread_cap_unset').nullable(),
    retentionDays: z.number().int().positive().nullable(),
    retention: z.enum(['keeps_every_row', 'days']),
    inventsLimits: z.literal(false),
  }),
  samples: [{ verdict: 'accept' }],
});
export type NotifyInboxPolicy = z.output<typeof NOTIFY_INBOX_POLICY.output>;
