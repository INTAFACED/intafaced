import { getAddress as toChecksum } from 'viem';
import type { Address, Hex } from 'viem';
import type { ChainIdentityReader } from '../chain/identity.js';

export interface AccountRecord {
  readonly id: string;
  readonly userId: string;
  readonly chainId: number;
  readonly address: Address;
  readonly owner: Address;
  readonly userSalt: Hex;
  readonly deployed: boolean;
  readonly deployedGenesisHash?: Hex | null;
  readonly verifiedAt: Date | null;
}

export interface AccountUpsert {
  userId: string;
  chainId: number;
  address: Address;
  owner: Address;
  userSalt: Hex;
  deployed: boolean;
  deployedGenesisHash?: Hex | null;
  verifiedAt: Date | null;
}

export interface AccountStore {
  findByAddress(chainId: number, address: Address): Promise<AccountRecord | null>;
  markDeployed(chainId: number, address: Address, at: Date, genesisHash: Hex | null): Promise<void>;
}

export class MemoryAccountStore implements AccountStore {
  readonly rows = new Map<string, AccountRecord>();
  #seq = 0;

  #key(chainId: number, address: Address): string {
    return `${chainId}:${address.toLowerCase()}`;
  }

  async upsert(record: AccountUpsert): Promise<AccountRecord> {
    const key = this.#key(record.chainId, record.address);
    const existing = this.rows.get(key);
    const next: AccountRecord = {
      id: existing?.id ?? `mem-${++this.#seq}`,
      userId: record.userId,
      chainId: record.chainId,
      address: toChecksum(record.address),
      owner: toChecksum(record.owner),
      userSalt: record.userSalt,
      deployed: record.deployed || (existing?.deployed ?? false),
      deployedGenesisHash: record.deployed ? (record.deployedGenesisHash ?? null) : (existing?.deployedGenesisHash ?? null),
      verifiedAt: record.verifiedAt ?? existing?.verifiedAt ?? null,
    };
    this.rows.set(key, next);
    return next;
  }

  async findByAddress(chainId: number, address: Address): Promise<AccountRecord | null> {
    return this.rows.get(this.#key(chainId, address)) ?? null;
  }

  async markDeployed(chainId: number, address: Address, _at: Date, genesisHash: Hex | null): Promise<void> {
    const key = this.#key(chainId, address);
    const existing = this.rows.get(key);
    if (existing) this.rows.set(key, { ...existing, deployed: true, deployedGenesisHash: genesisHash });
  }
}

export interface RegistryConfig {
  readonly chainId: number;
}

export class AccountRegistry {
  constructor(
    private readonly store: AccountStore,
    private readonly config: RegistryConfig,
    private readonly identity?: ChainIdentityReader,
  ) {}

  async #genesis(): Promise<Hex | null> {
    return this.identity ? (await this.identity({ fresh: true })).genesisHash : null;
  }

  async ownerOfRecord(address: Address): Promise<AccountRecord | null> {
    return this.store.findByAddress(this.config.chainId, address);
  }

  async recordDeployment(address: Address, at: Date = new Date()): Promise<void> {
    const genesis = await this.#genesis().catch(() => null);
    await this.store.markDeployed(this.config.chainId, address, at, genesis);
  }
}
