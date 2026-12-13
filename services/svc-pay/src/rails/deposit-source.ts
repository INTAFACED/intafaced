import { keccak256, toBytes } from 'viem';
import { mnemonicToAccount } from 'viem/accounts';
import type { Address } from 'viem';
import { TESTNET_CHAIN_IDS } from './evm-signer.js';

export interface DerivedDepositAddress {
  readonly address: Address;
  readonly index: bigint;
  readonly path: string;
}

export interface DepositAddressSource {
  readonly kind: string;
  supportsChain(chainId: number): boolean;
  addressFor(paymentId: string, assetId: string): Address;
  deriveAddress?(paymentId: string, assetId: string, collisionOffset?: number): DerivedDepositAddress;
  verifyAssignment?(assignment: DerivedDepositAddress): boolean;
}

export class DepositSourceUnsetError extends Error {
  readonly code = 'pay.deposit_source_unset';
  constructor(detail: string) {
    super(`pay.deposit_source_unset: ${detail}`);
    this.name = 'DepositSourceUnsetError';
  }
}

export class DepositSourceChainRefusedError extends Error {
  readonly code = 'pay.deposit_source_chain_refused';
  constructor(kind: string, chainId: number) {
    super(`pay.deposit_source_chain_refused: the ${kind} deposit source does not serve chain id ${chainId}`);
    this.name = 'DepositSourceChainRefusedError';
  }
}

const PUBLIC_TEST_PHRASE = 'test test test test test test test test test test test junk';

export class TestnetDepositAddresses implements DepositAddressSource {
  readonly kind = 'testnet';

  private constructor(private readonly phrase: string) {
    mnemonicToAccount(phrase);
  }

  static default(): TestnetDepositAddresses {
    return new TestnetDepositAddresses(PUBLIC_TEST_PHRASE);
  }

  static fromFixturePhrase(phrase: string): TestnetDepositAddresses {
    return new TestnetDepositAddresses(phrase);
  }

  supportsChain(chainId: number): boolean {
    return TESTNET_CHAIN_IDS.has(chainId);
  }

  deriveAddress(paymentId: string, assetId: string, collisionOffset = 0): DerivedDepositAddress {
    if (!Number.isInteger(collisionOffset) || collisionOffset < 0) {
      throw new Error(`collisionOffset must be a non-negative integer (got ${collisionOffset})`);
    }
    const digest = BigInt(keccak256(toBytes(`${paymentId}:${assetId}`)));
    const baseIndex = digest & 0x3fff_ffff_ffff_ffffn;
    const index = (baseIndex + BigInt(collisionOffset)) & 0x3fff_ffff_ffff_ffffn;
    const high = Number((index >> 31n) & 0x7fff_ffffn);
    const low = Number(index & 0x7fff_ffffn);
    const path = `m/44'/60'/0'/${high}/${low}` as const;
    return {
      address: mnemonicToAccount(this.phrase, { path }).address,
      index,
      path,
    };
  }

  addressFor(paymentId: string, assetId: string): Address {
    return this.deriveAddress(paymentId, assetId, 0).address;
  }

  verifyAssignment(assignment: DerivedDepositAddress): boolean {
    if (assignment.index < 0n || assignment.index > 0x3fff_ffff_ffff_ffffn) return false;
    const high = Number((assignment.index >> 31n) & 0x7fff_ffffn);
    const low = Number(assignment.index & 0x7fff_ffffn);
    const expectedPath = `m/44'/60'/0'/${high}/${low}` as const;
    if (assignment.path !== expectedPath) return false;
    const derived = mnemonicToAccount(this.phrase, { path: expectedPath }).address;
    return derived.toLowerCase() === assignment.address.toLowerCase();
  }
}
