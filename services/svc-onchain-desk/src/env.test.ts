import { readFileSync } from 'node:fs';
import { testS2sEnv } from '@intafaced/contracts/service-keys-testkit';
import { NETWORK } from '@intafaced/onchain-desk-contract';
import { afterEach, describe, expect, it } from 'vitest';
import { readSettings } from './env.js';

const SET = {
  EDGE_PRINCIPAL_PUBLIC_KEY: 'A'.repeat(43),
  EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS: '60',
  EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS: '5',
  DATABASE_URL: 'postgres://db.internal:5432/desk?sslmode=verify-full',
  IDENTITY_URL: 'http://identity.internal:4002',
  INTERNAL_SERVICE_SECRET: 'x'.repeat(32),
  INTERNAL_SERVICE_BODY_BIND: 'require',
  ...testS2sEnv('svc-onchain-desk'),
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

describe('whether an account is frozen', () => {
  // Catches: a service that starts without anybody to ask, and so either orders nothing at all or goes on for somebody who froze everything.
  it('can be asked, or nothing starts', () => {
    const { identity } = settings({});
    expect(identity.url).toBe(SET.IDENTITY_URL);
    // With a key of its own, since svc-identity takes nothing else on a server.
    expect(identity.s2s).toMatchObject({ mode: 'keypair', signer: { service: 'svc-onchain-desk' } });
    expect(() => settings({ S2S_SIGNING_KID: '', S2S_SIGNING_KEY: '' })).toThrow('S2S_SIGNING_KID');
    for (const blank of ['IDENTITY_URL', 'INTERNAL_SERVICE_SECRET'])
      expect(() => settings({ [blank]: '' })).toThrow('onchain_desk.identity_unset');
  });
});

describe('our fee', () => {
  const { mostBps, recipient } = NETWORK.fee;
  const fee = (bps: number, to: string) => ({ ONCHAIN_DESK_FEE_BPS: String(bps), ONCHAIN_DESK_FEE_RECIPIENT: to });

  // Catches: a service that starts with a fee the app refuses to sign, so nobody could order anything, or one that pays somebody else.
  it('is one the app knows, or nothing starts', () => {
    expect(settings(fee(mostBps, recipient)).fee).toEqual({ bps: mostBps, recipient: recipient.toLowerCase(), label: 'TEST' });
    expect(settings(fee(1, recipient.toLowerCase())).fee.bps).toBe(1);
    expect(settings(fee(0, '')).fee).toMatchObject({ bps: 0, recipient: null });
    expect(() => settings(fee(mostBps + 1, recipient))).toThrow('onchain_desk.fee_unknown');
    expect(() => settings(fee(mostBps, `0x${'fe'.repeat(20)}`))).toThrow('onchain_desk.fee_unknown');
  });

  // Catches: the beta's own setting for who is paid changing without the app hearing of it, which would close this room there.
  it('goes to the test address our practice machines are set to', () => {
    const values: unknown = JSON.parse(
      readFileSync(new URL('../../../tooling/profiles/test-owner-values/trade.json', import.meta.url), 'utf8'),
    );
    expect(values).toMatchObject({ values: { TRADE_USER_VENUE_BUILDER_ADDRESS: { value: recipient.toLowerCase() } } });
  });
});
