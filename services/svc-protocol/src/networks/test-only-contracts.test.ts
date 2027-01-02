import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { assertTestNetwork } from '../deployments/sepolia-deploy-env.js';
import { loadNetworkRegistry } from './registry.js';
import { assertContractsOnTestNetwork, type TestOnlyContracts } from './test-only-contracts.js';

const ZERO = `0x${'0'.repeat(40)}`;
const SET = `0x${'12'.repeat(20)}`;
const blank: TestOnlyContracts = {
  PROTOCOL_FACTORY_ADDRESS: ZERO,
  PROTOCOL_IMPLEMENTATION_ADDRESS: ZERO,
  PROTOCOL_AMM_FACTORY_ADDRESS: ZERO,
  PROTOCOL_PQ_FACTORY_ADDRESS: ZERO,
  PROTOCOL_P2P_ESCROW_ADDRESS: ZERO,
  PROTOCOL_P2P_ESCROW_JUDGE_ADDRESS: ZERO,
};
const networks = loadNetworkRegistry();
const names = Object.keys(blank) as (keyof TestOnlyContracts)[];

describe('our own contracts stay on test networks until they are audited', () => {
  it.each(names)('the service refuses to start with %s on a real or an unlisted network', (name) => {
    for (const chain of [1, 8453, 999_999]) {
      expect(() => assertContractsOnTestNetwork({ ...blank, [name]: SET, PROTOCOL_CHAIN_ID: chain }, networks)).toThrow(name);
    }
  });

  it('starts with them on the test networks, and with none of them anywhere', () => {
    const all = Object.fromEntries(names.map((name) => [name, SET])) as TestOnlyContracts;
    for (const chain of [84532, 31337]) {
      expect(() => assertContractsOnTestNetwork({ ...all, PROTOCOL_CHAIN_ID: chain }, networks)).not.toThrow();
    }
    expect(() => assertContractsOnTestNetwork({ ...blank, PROTOCOL_CHAIN_ID: 8453 }, networks)).not.toThrow();
  });

  it('is asked when the service starts, and covers every contract address among the settings', () => {
    const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
    expect(source('../index.ts')).toContain('assertContractsOnTestNetwork(env, loadNetworks());');
    const inEnv = [...source('../env.ts').matchAll(/^\s+(PROTOCOL_\w+): evmAddressDefaultZero,/gm)].map((found) => found[1]);
    expect(inEnv.sort()).toEqual([...names].sort());
  });

  it('the deploy script deploys to the test networks only', () => {
    for (const chain of [1, 8453, 999_999]) expect(() => assertTestNetwork(chain)).toThrow(/test networks only/);
    for (const chain of [84532, 31337]) expect(() => assertTestNetwork(chain)).not.toThrow();
  });
});
