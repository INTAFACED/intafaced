import { keccak256, toBytes } from 'viem';
import { mnemonicToAccount } from 'viem/accounts';
import type { Address } from 'viem';
import { TESTNET_CHAIN_IDS } from './evm-signer.js';

/**
 * The only thing `EvmLiveChain` knows about where deposit addresses come from.
 * A provider (HSM, MPC wallet, xpub service) implements this later; the seed
 * phrase then never enters this process or its settings. No provider is bought
 * yet (owner decision 2026-10-19), so the one implementation here is
 * `TestnetDepositAddresses`.
 */
export interface DerivedDepositAddress {
  readonly address: Address;
  /** Non-negative derivation slot identity recorded in the durable address journal. */
  readonly index: bigint;
  /** Canonical derivation path for operator recovery and import verification. */
  readonly path: string;
}

export interface DepositAddressSource {
  /** Short label for the boot log, e.g. `testnet`. */
  readonly kind: string;
  /** Whether this source may hand out addresses for the chain. A false answer refuses boot. */
  supportsChain(chainId: number): boolean;
  /** Pure function of the payment: a restart or another replica gives the same address. */
  addressFor(paymentId: string, assetId: string): Address;
  /**
   * Structured derivation with explicit index and path identity. `collisionOffset` (default 0)
   * advances to a deterministic alternate slot only when a durable journal records that the
   * primary slot is already owned by another payment.
   */
  deriveAddress?(paymentId: string, assetId: string, collisionOffset?: number): DerivedDepositAddress;
  /**
   * Verify that a claimed `(address, index, path)` really derives from this source before an
   * operator import is accepted into the durable journal.
   */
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

/** Public anvil dev phrase. Funds sent to these addresses on a live chain are lost; test chains only. */
const PUBLIC_TEST_PHRASE = 'test test test test test test test test test test test junk';

/**
 * Deposit addresses for local and public test chains. It refuses every other
 * chain id. Addresses are HD-derived at `m/44'/60'/0'/<high>/<low>` from a
 * public throwaway phrase held in code, so they are stable across restarts;
 * no setting carries a phrase.
 */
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

  /**
   * Two 31-bit path levels from one keccak digest (62 bits), so two payments
   * sharing an address is about 2^-62 per pair rather than 2^-31.
   */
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
