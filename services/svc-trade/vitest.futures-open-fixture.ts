import { beforeEach } from 'vitest';

beforeEach(() => {
  process.env.TRADE_FUTURES_ENABLED = 'true';
  process.env.TRADE_FUTURES_JOBS_ENABLED = 'true';
  process.env.TRADE_COLLATERAL_HAIRCUT_BPS = '0';
});
