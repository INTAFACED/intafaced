import { afterAll, beforeAll, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { createTradeDatabase, ideasLogin } from '../../trade-database.testkit.js';
import { assertCannotRaise, assertIdeasHaveLogin } from './ideas-login.js';

let db: TestDatabase;
beforeAll(async () => void (db = await createTradeDatabase()), 120_000);
afterAll(async () => db?.drop(), 30_000);

// Catches: an idea that can give itself a higher limit, a longer life or more money, however its own code went wrong.
it.each([
  'INSERT INTO trade.quant_run_limits SELECT * FROM trade.quant_run_limits',
  'UPDATE trade.quant_run_limits SET max_order = max_order * 2',
  'DELETE FROM trade.quant_run_limits',
  'TRUNCATE trade.quant_run_limits',
  'INSERT INTO trade.quant_signal_runs SELECT * FROM trade.quant_signal_runs',
  'UPDATE trade.quant_signal_runs SET order_value = 1000000',
  'UPDATE trade.quant_signal_runs SET money = 1000000, per_market = 1000000',
  'UPDATE trade.quant_signal_runs SET stop_percent = 99',
  'UPDATE trade.quant_signal_runs SET ends_at = NULL',
  'UPDATE trade.quant_live_runs SET cap = 1000000',
  'UPDATE trade.user_venue_daily_loss_limits SET limit_amount = 1000000',
  'UPDATE trade.user_venue_daily_loss_limits SET reached_at = NULL',
  'DELETE FROM trade.quant_live_halts',
  'SELECT trade.let_ideas_trade()',
])('the login an idea trades with is refused: %s', async (words) => {
  await expect(ideasLogin(db.sql).unsafe(words)).rejects.toMatchObject({ code: '42501' });
});

// Catches: a server set up so that its ideas trade with a login that may raise their limits after all.
it('starts with that login, and with none that may change a limit', async () => {
  await expect(assertCannotRaise(ideasLogin(db.sql))).resolves.toBeUndefined();
  await expect(assertCannotRaise(db.sql)).rejects.toThrow('can change a limit');
});

it('lets no idea trade on a real server without it', () => {
  expect(() => assertIdeasHaveLogin({ trade: true, url: '', isTest: false })).toThrow('TRADE_IDEAS_DATABASE_URL');
  expect(() => assertIdeasHaveLogin({ trade: false, url: '', isTest: false })).not.toThrow();
  expect(() => assertIdeasHaveLogin({ trade: true, url: 'postgres://a', isTest: false })).not.toThrow();
});
