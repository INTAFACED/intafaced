import { describe, expect, it } from 'vitest';
import {
  BETA_POSTURE_ENV,
  BETA_POSTURE_REFUSE_CODE,
  BetaPostureError,
  KNOWN_DEV_PRIVATE_KEYS,
  LocalTestFixtureError,
  PRODUCTION_POSTURE_REFUSE_CODE,
  ProductionPostureError,
  SANCTIONS_REGIONS_ENV,
  SANCTIONS_SOURCE_ENV,
  SCREENING_FAIL_CLOSED_ENV,
  assertNoLocalTestFixtures,
  baseEnvSchema,
  betaPostureIssues,
  isBetaPostureEnv,
  isProductionPosture,
  loadEnv,
  s2sEnvSchema,
  screeningFailClosedFromEnv,
  testNetworksAllowed,
} from './index.js';

type Env = Record<string, string | undefined>;
const REAL = 'q8Vx2mZr7LpT4nBw9KcYh3JdFgA6sUeO1iRtXvNzMoE';
const schema = baseEnvSchema.merge(s2sEnvSchema);

const beta = (extra: Env = {}): Env => ({
  APP_ENV: 'staging',
  [BETA_POSTURE_ENV]: 'test-networks',
  INTERNAL_SERVICE_SECRET: REAL,
  INTERNAL_SERVICE_BODY_BIND: 'require',
  S2S_AUTH_MODE: 'keypair',
  PAY_CRYPTO_RPC_URL: 'https://sepolia.base.org',
  PAY_CRYPTO_CHAIN_ID: '84532',
  PROTOCOL_CHAIN_ID: '11155111',
  PROTOCOL_RPC_URL: 'https://eth-sepolia.g.alchemy.com/v2/k',
  TRADE_USER_VENUE_URL: 'https://api.hyperliquid-testnet.xyz',
  BANK_CARD_ISSUER: 'card-sim',
  BANK_ONRAMP_PARTNER: 'payin-sim',
  BANK_TEST_PARTNER: 'off',
  [SANCTIONS_REGIONS_ENV]: 'ZZ:TEST sanctions list stand-in',
  [SANCTIONS_SOURCE_ENV]: 'TEST fixture',
  ...extra,
});

describe('the beta posture boots on TEST networks', () => {
  it('loads its env, opens TEST networks, takes the labelled TEST sanctions list, and stays in production posture', () => {
    const env = beta();
    expect(() => loadEnv(schema, env)).not.toThrow();
    expect(betaPostureIssues(env)).toEqual([]);
    expect(isBetaPostureEnv(env)).toBe(true);
    expect(testNetworksAllowed(env)).toBe(true);
    expect(() => assertNoLocalTestFixtures(env)).not.toThrow();
    expect(isProductionPosture(env)).toBe(true);
    expect(screeningFailClosedFromEnv(env)).toBe(true);
  });
});

describe('the same posture refuses one planted mainnet, real bank or real card route', () => {
  it('reads every network and every address inside a setting that names several nodes', () => {
    const sepolia = 'https://eth-sepolia.example/v2/k';
    const issues = (nodes: unknown, key = 'PROTOCOL_WALLET_NODE_URLS') =>
      betaPostureIssues(beta({ [key]: typeof nodes === 'string' ? nodes : JSON.stringify(nodes) }));
    expect(issues({ 84532: 'http://127.0.0.1:8545', 421614: 'https://sepolia-rollup.arbitrum.io/rpc', 11155111: sepolia })).toEqual([]);
    const planted: Array<[string, unknown, string]> = [
      ['a real network beside a test one', { 11155111: sepolia, 1: 'https://node.example' }, 'not a public TEST network'],
      ['a real network behind an address of our own', { 8453: 'http://127.0.0.1:8545' }, 'not a public TEST network'],
      ['a real address under the number of a test one', { 11155111: 'https://eth.llamarpc.com' }, 'mainnet endpoint'],
      ['a real address in its own words', { 11155111: sepolia, 84532: 'https://base-mainnet.g.example/v2/k' }, 'mainnet endpoint'],
      ['a number in other words', { '0xaa36a7': sepolia }, 'not a public TEST network'],
      ['a number with something beside it', { ' 1': sepolia }, 'not a public TEST network'],
      ['no address', { 11155111: 'somewhere' }, 'without a URL'],
      ['a list', [sepolia], 'is not JSON'],
      ['no JSON', '{"1":"https://node.example"', 'is not JSON'],
    ];
    for (const [what, nodes, why] of planted) {
      expect(issues(nodes), what).toEqual([expect.stringContaining(why)]);
      expect(issues(nodes, 'TEST_WALLET_PROVIDER_RPC_URLS'), what).toEqual([expect.stringMatching(/^TEST_WALLET_PROVIDER_RPC_URLS /)]);
    }
    // The address can hold a key, so what is said never repeats it.
    expect(issues({ 1: 'https://node.example/v2/secret-key' }).join()).not.toContain('secret-key');
  });

  it.each([
    ['a real network in the wallet’s nodes', { PROTOCOL_WALLET_NODE_URLS: '{"1":"https://node.example"}' }, 'PROTOCOL_WALLET_NODE_URLS'],
    ['a Base mainnet chain id', { PAY_CRYPTO_CHAIN_ID: '8453' }, 'PAY_CRYPTO_CHAIN_ID'],
    ['an Ethereum mainnet chain id', { PROTOCOL_CHAIN_ID: '1' }, 'PROTOCOL_CHAIN_ID'],
    ['the Hyperliquid mainnet API', { TRADE_USER_VENUE_URL: 'https://api.hyperliquid.xyz' }, 'TRADE_USER_VENUE_URL'],
    ['a mainnet RPC host', { PROTOCOL_RPC_URL: 'https://eth-mainnet.g.alchemy.com/v2/k' }, 'PROTOCOL_RPC_URL'],
    [
      'a mainnet venue in a list',
      { TRADE_USER_VENUE_URLS: 'https://api.hyperliquid-testnet.xyz,https://api.hyperliquid.xyz' },
      'TRADE_USER_VENUE_URLS',
    ],
    ['a real card issuer', { BANK_CARD_ISSUER: 'acme-issuing' }, 'BANK_CARD_ISSUER'],
    ['a real pay-in partner', { BANK_ONRAMP_PARTNER: 'acme-bank' }, 'BANK_ONRAMP_PARTNER'],
  ] as const)('%s', (_label, planted, key) => {
    const env = beta(planted);
    expect(betaPostureIssues(env)).toHaveLength(1);
    let caught: unknown;
    try {
      loadEnv(schema, env);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(BetaPostureError);
    expect((caught as BetaPostureError).code).toBe(BETA_POSTURE_REFUSE_CODE);
    expect((caught as Error).message).toContain(key);
    expect((caught as Error).message).not.toContain(Object.values(planted)[0]);
  });

  it('refuses the switch outside staging and any other switch value', () => {
    expect(() => loadEnv(schema, beta({ APP_ENV: 'prod' }))).toThrow(BetaPostureError);
    expect(() => loadEnv(schema, beta({ APP_ENV: 'dev' }))).toThrow(BetaPostureError);
    expect(() => loadEnv(schema, beta({ [BETA_POSTURE_ENV]: 'mainnet' }))).toThrow(BetaPostureError);
    expect(isBetaPostureEnv(beta({ APP_ENV: 'prod' }))).toBe(false);
    expect(testNetworksAllowed(beta({ APP_ENV: 'prod' }))).toBe(false);
  });
});

describe("staging's refusals still hold, in the beta posture and without it", () => {
  it('a dev key refuses the beta posture as it refuses staging', () => {
    for (const env of [
      beta({ PAY_KEY: KNOWN_DEV_PRIVATE_KEYS[0] }),
      { ...beta({ PAY_KEY: KNOWN_DEV_PRIVATE_KEYS[0] }), [BETA_POSTURE_ENV]: undefined },
    ]) {
      let caught: unknown;
      try {
        loadEnv(schema, env);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(ProductionPostureError);
      expect((caught as ProductionPostureError).code).toBe(PRODUCTION_POSTURE_REFUSE_CODE);
    }
  });

  it("a local dev chain refuses the beta posture through staging's own check, and the beta check refuses it too", () => {
    const env = beta({ PROTOCOL_CHAIN_ID: '31337' });
    expect(() => loadEnv(schema, env)).toThrow(ProductionPostureError);
    expect(betaPostureIssues(env).join()).toContain('PROTOCOL_CHAIN_ID');
  });

  it('screening stays fail-closed: an explicit off refuses the beta posture and is ignored by the switch', () => {
    const env = beta({ [SCREENING_FAIL_CLOSED_ENV]: 'off' });
    expect(() => assertNoLocalTestFixtures(env)).toThrow(LocalTestFixtureError);
    expect(screeningFailClosedFromEnv(env)).toBe(true);
  });

  it('plain staging, with no switch, still refuses the TEST sanctions list and opens no TEST network', () => {
    const staging = { ...beta(), [BETA_POSTURE_ENV]: undefined };
    expect(() => assertNoLocalTestFixtures(staging)).toThrow(LocalTestFixtureError);
    expect(testNetworksAllowed(staging)).toBe(false);
    expect(betaPostureIssues(staging)).toEqual([]);
  });
});
