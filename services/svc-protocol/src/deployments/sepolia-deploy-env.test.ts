import { describe, expect, it } from 'vitest';
import { KNOWN_DEV_PRIVATE_KEYS } from '@intafaced/config';
import { CIRCLE_USDC_BASE_SEPOLIA, ENTRYPOINT_V07, parseSepoliaDeployEnv, SEPOLIA_CHAIN_ID } from './sepolia-deploy-env.js';

const KEY = `0x${'ab'.repeat(32)}`;
const RPC = 'https://sepolia.base.org';

function base(over: Record<string, string | undefined> = {}) {
  return {
    PROTOCOL_CHAIN_ID: String(SEPOLIA_CHAIN_ID),
    PROTOCOL_RPC_URL: RPC,
    PROTOCOL_DEPLOYER_KEY: KEY,
    PROTOCOL_ENTRYPOINT_ADDRESS: ENTRYPOINT_V07,
    PROTOCOL_USDC_ADDRESS: CIRCLE_USDC_BASE_SEPOLIA,
    ...over,
  };
}

describe('parseSepoliaDeployEnv', () => {





  it('refuses a ws RPC: svc-indexer reads the chain over HTTP', () => {
    expect(() => parseSepoliaDeployEnv(base({ PROTOCOL_RPC_URL: 'wss://base-sepolia-rpc.publicnode.com' }))).toThrow(
      /PROTOCOL_RPC_URL must be an http\(s\) URL/,
    );
  });

  it('refuses every public Anvil/Hardhat key, with or without 0x', () => {
    for (const key of KNOWN_DEV_PRIVATE_KEYS) {
      expect(() => parseSepoliaDeployEnv(base({ PROTOCOL_DEPLOYER_KEY: key }))).toThrow(/public Anvil\/Hardhat key/);
      expect(() => parseSepoliaDeployEnv(base({ PROTOCOL_DEPLOYER_KEY: key.slice(2).toUpperCase() }))).toThrow(/public Anvil\/Hardhat key/);
    }
  });
});



