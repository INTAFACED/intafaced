import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;

/** For one account. The list is answered whole, so it has an end: the newest. */
export const TRADE_CHECKS_MAX = 5000;
/** A review stands open for minutes, and an answer can take a while. What is older than this isn't about the market of that order. */
export const TRADE_CHECKS_AGO_MS = 900_000;

/** Which of the person's accounts, as the app tells them apart. Only this person ever reads what is kept under it. */
const account = z.string().min(1).max(160);
const market = z.string().min(1).max(80);
const lines = z.array(z.string().min(1).max(80)).max(8);

/** Their own checklist as it stood when they sent an order: what was ticked and what was left open. `at`: when it was sent, by this service's clock. */
export const tradeCheckSchema = z.object({ market, ticked: lines, open: lines, at: z.string().datetime() }).strict();
export type TradeCheck = z.infer<typeof tradeCheckSchema>;

const ACCOUNT = 'venue:0x1111111111111111111111111111111111111111:';
const ORDER = '22222222-2222-4222-8222-222222222222';

export const TRADE_CHECKS_LIST = defineProcedure({
  ...base,
  name: 'trade.checks.list',
  kind: 'query',
  path: 'checks.list',
  access: { caller: 'scope', scope: 'trade:read' },
  refusals: {},
  input: z.object({ account }).strict(),
  /** The newest first. */
  output: z.object({ checks: z.array(tradeCheckSchema).max(TRADE_CHECKS_MAX) }).strict(),
  samples: [
    { verdict: 'accept', input: { account: ACCOUNT } },
    { verdict: 'refuse', input: { account: '' } },
  ],
});

/** Keeps it once. `id`: this press. Sent again after a lost answer it is the same one. `agoMs`: how long ago it was pressed, because a device's clock may be off. */
export const TRADE_CHECKS_KEEP = defineProcedure({
  ...base,
  name: 'trade.checks.keep',
  kind: 'mutation',
  path: 'checks.keep',
  // A tick says that the person looked themselves, so no program's key sets one.
  access: { caller: 'scope', scope: 'trade:write', keys: 'never' },
  refusals: {},
  input: z
    .object({ id: z.string().guid(), account, market, ticked: lines, open: lines, agoMs: z.number().int().min(0).max(TRADE_CHECKS_AGO_MS) })
    .strict()
    .refine(({ ticked, open }) => ticked.length + open.length > 0, { error: 'A checklist has at least one line' }),
  /** What is kept under this press. */
  output: z.object({ check: tradeCheckSchema }).strict(),
  samples: [
    {
      verdict: 'accept',
      input: { id: ORDER, account: ACCOUNT, market: 'BTC-PERP', ticked: ['With the trend'], open: ['No big news'], agoMs: 900 },
    },
    {
      verdict: 'refuse',
      input: { id: ORDER, account: ACCOUNT, market: 'BTC-PERP', ticked: [], open: [], agoMs: 900 },
    },
    { verdict: 'refuse', input: { id: ORDER, account: ACCOUNT, market: 'BTC-PERP', ticked: ['With the trend'], open: [], agoMs: -1 } },
  ],
});
