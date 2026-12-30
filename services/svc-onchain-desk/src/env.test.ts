import { afterEach, describe, expect, it } from 'vitest';
import { readSettings } from './env.js';

const SET = {
  EDGE_PRINCIPAL_PUBLIC_KEY: 'A'.repeat(43),
  EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS: '60',
  EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS: '5',
  DATABASE_URL: 'postgres://db.internal:5432/desk',
  ONCHAIN_DESK_RPC_URL: 'https://ethereum-sepolia-rpc.publicnode.com',
  ONCHAIN_DESK_ORDER_BOOK_URL: 'https://api.cow.fi/sepolia',
  ONCHAIN_DESK_FEE_BPS: '0',
  ONCHAIN_DESK_MAX_OFF_MARKET_BPS: '500',
  ONCHAIN_DESK_PRACTICE: 'off',
};
const LOCAL = { ONCHAIN_DESK_RPC_URL: 'http://127.0.0.1:6262', ONCHAIN_DESK_ORDER_BOOK_URL: 'http://127.0.0.1:6263' };
const around = process.env;
/** Only these are set: what a test machine has around it isn't a server's. */
const settings = (more: Record<string, string>) => {
  process.env = { ...SET, ...more };
  return readSettings();
};
afterEach(() => void (process.env = around));

describe('what stands on this machine', () => {
  // Catches: signed orders handed to a book on a server's own machine, or test coins given away, outside development.
  it('is only for development', () => {
    expect(settings({ APP_ENV: 'prod' })).toMatchObject({ practice: false, orderBookUrl: SET.ONCHAIN_DESK_ORDER_BOOK_URL });
    for (const APP_ENV of ['prod', 'staging']) {
      for (const host of ['127.0.0.1', 'localhost', 'LOCALHOST'])
        expect(() => settings({ APP_ENV, ONCHAIN_DESK_ORDER_BOOK_URL: `http://${host}:6263` })).toThrow('onchain_desk.order_book_refused');
      expect(() => settings({ APP_ENV, ONCHAIN_DESK_PRACTICE: 'on' })).toThrow('onchain_desk.practice_refused');
    }
    expect(settings({ APP_ENV: 'dev', ONCHAIN_DESK_PRACTICE: 'on', ...LOCAL })).toMatchObject({ practice: true });
  });
});
