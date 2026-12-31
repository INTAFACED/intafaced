import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { isScanCondition, SCAN_FLOORS, SCAN_METRICS, SCAN_SPANS, SCAN_WAYS, SCAN_WHICH } from './scan-rules.js';

const base = { service: 'svc-notify', module: 'notify', transport: 'trpc' } as const;
const READ = { caller: 'scope', scope: 'notify:read', module: 'notify' } as const;
const WRITE = { caller: 'scope', scope: 'notify:write', module: 'notify' } as const;
const isoTime = z.string().datetime({ offset: true });

/** Each is looked at every minute, so a person may have this many. */
export const MOST_WATCHED_SCANS = 10;
export const SCAN_LIMIT = 'notify.scan_limit' as const;
export const SCAN_GONE = 'notify.scan_not_found' as const;

const conditionSchema = z
  .object({ of: z.enum(SCAN_METRICS), way: z.enum(SCAN_WAYS), than: z.number().finite() })
  .strict()
  .refine(isScanCondition, 'not a condition of a scan');
/** What a watched scan asks. The service keeps its own copy: a scan that is changed on the desk is watched as it was, until it is watched anew. */
export const scanAskSchema = z
  .object({
    span: z.union([z.literal(SCAN_SPANS[0]), z.literal(SCAN_SPANS[1]), z.literal(SCAN_SPANS[2])]),
    which: z.enum(SCAN_WHICH),
    floor: z.union([z.literal(SCAN_FLOORS[0]), z.literal(SCAN_FLOORS[1]), z.literal(SCAN_FLOORS[2]), z.literal(SCAN_FLOORS[3])]),
    when: z
      .array(conditionSchema)
      .min(1)
      .max(SCAN_METRICS.length)
      .refine((all) => new Set(all.map((one) => one.of)).size === all.length, 'each is asked once'),
  })
  .strict();

export const watchedScanSchema = z
  .object({
    id: z.string().guid(),
    /** The saved scan it was made from. */
    scanId: z.string(),
    name: z.string(),
    ask: scanAskSchema,
    active: z.boolean(),
    /** When this watch began. It begins anew after a pause. */
    createdAt: isoTime,
    /** When it was last looked at. Null: not yet. */
    checkedAt: isoTime.nullable(),
    /** The last message: when, and which markets had newly matched. */
    rang: z
      .object({ at: isoTime, symbols: z.array(z.string()) })
      .strict()
      .nullable(),
  })
  .strict();
export type WatchedScan = z.infer<typeof watchedScanSchema>;

const ID = '33333333-3333-4333-8333-333333333333';
const ask = { span: 1, which: 'all', floor: 1_000_000, when: [{ of: 'rsi', way: 'below', than: 30 }] };
const one = z.object({ scan: watchedScanSchema }).strict();

export const NOTIFY_WATCHED_SCANS = defineProcedure({
  ...base,
  name: 'notify.scans.list',
  kind: 'query',
  path: 'scans.list',
  access: READ,
  refusals: {},
  input: z.object({}).strict(),
  /** `kept` is false where nobody can read the markets, so there is nothing to watch. */
  output: z.object({ kept: z.boolean(), scans: z.array(watchedScanSchema) }).strict(),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

/** Tells the person when a market newly matches, also with the app closed. The same scan again is watched as it is asked now. */
export const NOTIFY_WATCH_SCAN = defineProcedure({
  ...base,
  name: 'notify.scans.watch',
  kind: 'mutation',
  path: 'scans.watch',
  access: WRITE,
  refusals: { [SCAN_LIMIT]: 'CONFLICT' },
  input: z.object({ scanId: z.string().min(1).max(64), name: z.string().trim().min(1).max(40), ask: scanAskSchema }).strict(),
  output: one,
  samples: [
    { verdict: 'accept', input: { scanId: 'a1', name: 'Oversold', ask } },
    { verdict: 'refuse', input: { scanId: 'a1', name: 'Oversold', ask: { ...ask, when: [] } } },
  ],
});

export const NOTIFY_SET_SCAN_ACTIVE = defineProcedure({
  ...base,
  name: 'notify.scans.setActive',
  kind: 'mutation',
  path: 'scans.setActive',
  access: { ...WRITE, keys: 'only_tighter' },
  refusals: { [SCAN_GONE]: 'NOT_FOUND' },
  input: z.object({ id: z.string().guid(), active: z.boolean() }).strict(),
  output: one,
  samples: [
    { verdict: 'accept', input: { id: ID, active: false } },
    { verdict: 'refuse', input: { id: 'x', active: false } },
  ],
});

export const NOTIFY_REMOVE_SCAN = defineProcedure({
  ...base,
  name: 'notify.scans.remove',
  kind: 'mutation',
  path: 'scans.remove',
  access: { ...WRITE, keys: 'never' },
  refusals: {},
  input: z.object({ id: z.string().guid() }).strict(),
  output: z.object({ removed: z.boolean() }).strict(),
  samples: [
    { verdict: 'accept', input: { id: ID } },
    { verdict: 'refuse', input: { id: 'x' } },
  ],
});
