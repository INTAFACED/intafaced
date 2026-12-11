import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { Account, Address, Hex } from 'viem';

export interface EvmSigner {
  readonly kind: string;
  readonly address: Address;
  supportsChain(chainId: number): boolean;
  account(): Account;
}

export const TESTNET_CHAIN_IDS: ReadonlySet<number> = new Set([
  31337,
  1337,
  11155111,
  17000,
  84532,
]);

export class SignerUnsetError extends Error {
  readonly code = 'pay.signer_unset';
  constructor(detail: string) {
    super(`pay.signer_unset: ${detail}`);
    this.name = 'SignerUnsetError';
  }
}

export class SignerChainRefusedError extends Error {
  readonly code = 'pay.signer_chain_refused';
  constructor(kind: string, chainId: number) {
    super(`pay.signer_chain_refused: the ${kind} signer does not sign for chain id ${chainId}`);
    this.name = 'SignerChainRefusedError';
  }
}

export class TestnetSigner implements EvmSigner {
  readonly kind = 'testnet';
  private readonly signing: ReturnType<typeof privateKeyToAccount>;

  private constructor(key: Hex) {
    this.signing = privateKeyToAccount(key);
  }

  static ephemeral(): TestnetSigner {
    return new TestnetSigner(generatePrivateKey());
  }

  static fromFixtureKey(key: Hex): TestnetSigner {
    return new TestnetSigner(key);
  }

  get address(): Address {
    return this.signing.address;
  }

  supportsChain(chainId: number): boolean {
    return TESTNET_CHAIN_IDS.has(chainId);
  }

  account(): Account {
    return this.signing;
  }
}
