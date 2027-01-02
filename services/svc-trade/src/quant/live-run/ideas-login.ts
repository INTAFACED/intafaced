import type { Sql } from 'postgres';

/**
 * The second way into our database: whatever lets an idea's order through goes this way, and the database itself refuses it a higher limit
 * (`drizzle/20270102060000_ideas_login.sql`). Called once at the start, so a login that may do more, or too little, never trades.
 */
export async function assertCannotRaise(ideas: Sql): Promise<void> {
  const [may] = await ideas<{ raises: boolean; begins: boolean; trades: boolean }[]>`
    SELECT has_table_privilege('trade.quant_run_limits', 'INSERT, UPDATE, DELETE, TRUNCATE')
        OR has_any_column_privilege('trade.quant_run_limits', 'INSERT, UPDATE') AS raises,
      has_any_column_privilege('trade.quant_signal_runs', 'INSERT') AS begins,
      has_table_privilege('trade.quant_run_limits', 'SELECT') AND has_table_privilege('trade.quant_live_run_orders', 'INSERT') AS trades`;
  if (!may || may.raises || may.begins)
    throw new Error('TRADE_IDEAS_DATABASE_URL: this login can change a limit, so no idea may trade with it');
  if (!may.trades) throw new Error('TRADE_IDEAS_DATABASE_URL: this login was given nothing: call trade.let_ideas_trade() as svc_trade');
}

/** Outside a test stack no idea trades with the login that sets its limits. */
export function assertIdeasHaveLogin({
  trade,
  url,
  isTest,
}: {
  readonly trade: boolean;
  readonly url: string;
  readonly isTest: boolean;
}): void {
  if (trade && url === '' && !isTest)
    throw new Error('TRADE_STRATEGY_RUNS is on without TRADE_IDEAS_DATABASE_URL: an idea needs a login that cannot raise its limits');
}
