import { afterEach, expect, it, vi } from 'vitest';
import { readSettings } from '../src/env.js';

afterEach(() => vi.unstubAllEnvs());
const ALL = {
  NODE_ENV: 'development',
  APP_ENV: 'dev',
  DATABASE_URL: 'postgres://a:b@127.0.0.1:1/c',
  GET_PAID_RPC_URL: 'http://127.0.0.1:1',
  GET_PAID_TOKEN: `0x${'d0'.repeat(20)}`,
  GET_PAID_TRADING_PAYS_FROM: 'none',
  GET_PAID_PRACTICE: 'on',
  IDENTITY_URL: 'http://127.0.0.1:2',
  PROTOCOL_URL: 'http://127.0.0.1:3',
  LEDGER_URL: 'http://127.0.0.1:5',
  INTERNAL_SERVICE_SECRET: 'x'.repeat(32),
  GET_PAID_MONEY_URL: 'http://127.0.0.1:4',
};
const reads = (more: Record<string, string> = {}) => {
  vi.unstubAllEnvs();
  for (const [name, value] of Object.entries({ ...ALL, ...more })) vi.stubEnv(name, value);
  return readSettings();
};

// Catches: real money in reach, by one wrong setting.
it('doesn’t start on a network whose money is real, and practises nowhere but on this machine', () => {
  expect(reads().network.chainId).toBe(84_532);
  for (const GET_PAID_CHAIN_ID of ['8453', '1', '10', '42161', '137'])
    expect(() => reads({ GET_PAID_CHAIN_ID }), GET_PAID_CHAIN_ID).toThrow('get_paid.network_refused');
  for (const name of ['GET_PAID_RPC_URL', 'GET_PAID_TOKEN']) expect(() => reads({ [name]: '' }), name).toThrow('get_paid.network_unset');
  const away = 'https://node.example';
  for (const name of ['GET_PAID_RPC_URL', 'GET_PAID_TELEGRAM_API', 'GET_PAID_TOWN_URL'])
    expect(() => reads({ [name]: away }), name).toThrow('get_paid.practice_refused');
  expect(() => reads({ GET_PAID_PRACTICE: '', GET_PAID_TOWN_URL: 'http://127.0.0.1:5' })).toThrow('get_paid.practice_refused');
});

// Catches: a room that is open while nobody counts what the other parts of the app have promised from the same wallets.
it('doesn’t start anywhere without the one that knows what the wallets have promised', () => {
  expect(reads().moneyUrl).toBe(ALL.GET_PAID_MONEY_URL);
  const places: Record<string, string>[] = [{}, { APP_ENV: 'test' }, { NODE_ENV: 'production' }];
  for (const where of places) expect(() => reads({ ...where, GET_PAID_MONEY_URL: '' })).toThrow('get_paid.money_unset');
});

// Catches: a service that runs without knowing what comes out of trading, and lists it as a buyer's.
it('doesn’t start anywhere until somebody has said where trading pays out from', () => {
  const [one, two] = [`0x${'Ab'.repeat(20)}`, `0x${'12'.repeat(20)}`];
  expect(reads().network.trading).toEqual([]);
  expect(reads({ GET_PAID_TRADING_PAYS_FROM: `${one},${two}` }).network.trading).toEqual([one.toLowerCase(), two]);
  expect(() => reads({ GET_PAID_TRADING_PAYS_FROM: '' })).toThrow('get_paid.trading_pays_from_unset');
  expect(() => reads({ GET_PAID_TRADING_PAYS_FROM: `${one},somewhere` })).toThrow();
});
