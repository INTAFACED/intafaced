/**
 * What of their own checklist a person had ticked when they sent an order. It is a record of that moment: written once, and never changed by a list that
 * looks different tomorrow. Which trade it belongs to, the app works out from when the trade opened. Nobody but the person reads it.
 */
import type { Sql } from 'postgres';
import { z } from 'zod';
import { mountRecord, type RefusalOf } from '@intafaced/contracts/procedure-mount';
import { TRADE_CHECKS_KEEP, TRADE_CHECKS_LIST, TRADE_CHECKS_MAX, type TradeCheck } from '@intafaced/contracts/trade-checks-procedures';
import { router, TRPCError } from '@intafaced/contracts/trpc';

export interface ChecksKey {
  readonly userId: string;
  readonly account: string;
}
export type CheckSent = TradeCheck & { readonly id: string };
export interface TradeChecksStore {
  list(key: ChecksKey): Promise<TradeCheck[]>;
  /** What stands under this press afterwards. */
  keep(key: ChecksKey, sent: CheckSent): Promise<TradeCheck>;
}

const Row = z.object({ market: z.string(), ticked: z.array(z.string()), left_open: z.array(z.string()), sent_at: z.date() });
const checkOf = (row: z.infer<typeof Row>): TradeCheck => ({
  market: row.market,
  ticked: row.ticked,
  open: row.left_open,
  at: row.sent_at.toISOString(),
});

export const sqlTradeChecks = (sql: Sql): TradeChecksStore => ({
  async list({ userId, account }) {
    const rows = await sql`
      SELECT market, ticked, left_open, sent_at FROM trade.trade_checks
      WHERE user_id = ${userId} AND account = ${account}
      ORDER BY sent_at DESC, id
      LIMIT ${TRADE_CHECKS_MAX}`;
    return Row.array().parse(rows).map(checkOf);
  },
  async keep({ userId, account }, { id, market, ticked, open, at }) {
    await sql`
      INSERT INTO trade.trade_checks (user_id, id, account, market, ticked, left_open, sent_at)
      VALUES (${userId}, ${id}, ${account}, ${market}, ${ticked}, ${open}, ${at})
      ON CONFLICT (user_id, id) DO NOTHING`;
    const [row] = Row.array().parse(
      await sql`SELECT market, ticked, left_open, sent_at FROM trade.trade_checks WHERE user_id = ${userId} AND id = ${id}`,
    );
    if (!row) throw new Error('trade.trade_checks: the save left no row');
    return checkOf(row);
  },
});

/** Neither call has a no of its own. */
const NOTHING_REFUSED: RefusalOf = () => undefined;

export function tradeChecksRouter(store: TradeChecksStore | null | undefined, now: () => Date = () => new Date()) {
  const kept = (): TradeChecksStore => {
    if (!store) throw new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: 'No checklists are kept here' });
    return store;
  };
  return router({
    list: mountRecord(
      TRADE_CHECKS_LIST,
      async ({ ctx, input }) => ({ checks: await kept().list({ userId: ctx.principal.userId, ...input }) }),
      NOTHING_REFUSED,
    ),
    keep: mountRecord(
      TRADE_CHECKS_KEEP,
      async ({ ctx, input: { account, agoMs, ...sent } }) => ({
        check: await kept().keep(
          { userId: ctx.principal.userId, account },
          { ...sent, at: new Date(now().getTime() - agoMs).toISOString() },
        ),
      }),
      NOTHING_REFUSED,
    ),
  });
}
