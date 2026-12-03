import { getAddress, isAddress, type Address } from 'viem';
import { z } from 'zod';

/**
 * Durable journal for live EVM deposit address assignments (`pay.crypto_deposit_addresses`).
 *
 * Every newly assigned acceptance address is journalled with its original
 * `(chainId, paymentId, assetId, address, derivationIndex, derivationPath)` identity so
 * restarts, collision resolution, and concurrent replicas always preserve the exact address
 * originally handed to the payer.
 *
 * Historical process-only collision walks are never guessed from a hash:
 *   - Verified original assignments enter via `importVerified` (`status: 'assigned'`, `origin: 'imported'`).
 *   - Unverifiable assignments enter via `markUnavailable` (`status: 'unavailable'`, `origin: 'unverifiable'`),
 *     with NULL index/path, blocking hash-guessing while reserving any recorded address against collisions.
 */

export type AssignedDepositAddressRecord = {
  readonly status: 'assigned';
  readonly origin: 'derived' | 'imported';
  readonly chainId: number;
  readonly paymentId: string;
  readonly assetId: string;
  readonly address: Address;
  readonly derivationIndex: bigint;
  readonly derivationPath: string;
};

export type UnavailableDepositAddressRecord = {
  readonly status: 'unavailable';
  readonly origin: 'unverifiable';
  readonly chainId: number;
  readonly paymentId: string;
  readonly assetId: string;
  readonly address: Address | null;
  readonly derivationIndex: null;
  readonly derivationPath: null;
};

export type DepositAddressRecord = AssignedDepositAddressRecord | UnavailableDepositAddressRecord;

export type ClaimDepositAddressInput = {
  readonly chainId: number;
  readonly paymentId: string;
  readonly assetId: string;
  readonly address: Address;
  readonly derivationIndex: bigint;
  readonly derivationPath: string;
};

export type ImportVerifiedDepositAddressInput = ClaimDepositAddressInput;

export type MarkUnavailableDepositAddressInput = {
  readonly chainId: number;
  readonly paymentId: string;
  readonly assetId: string;
  readonly address?: Address | null;
};

export type ClaimDepositAddressResult =
  | { readonly kind: 'assigned'; readonly record: AssignedDepositAddressRecord }
  | { readonly kind: 'unavailable'; readonly record: UnavailableDepositAddressRecord }
  | { readonly kind: 'address_taken'; readonly owner: { readonly paymentId: string; readonly assetId: string } };

export class DepositAddressUnavailableError extends Error {
  readonly code = 'pay.deposit_address_unavailable';
  constructor(
    readonly paymentId: string,
    readonly assetId: string,
    detail = 'original deposit address assignment is unverifiable and cannot be guessed from a hash',
  ) {
    super(`pay.deposit_address_unavailable (${paymentId}/${assetId}): ${detail}`);
    this.name = 'DepositAddressUnavailableError';
  }
}

export class DepositAddressCollisionError extends Error {
  readonly code = 'pay.deposit_address_collision';
  constructor(detail: string) {
    super(`pay.deposit_address_collision: ${detail}`);
    this.name = 'DepositAddressCollisionError';
  }
}

export class DepositAddressImportError extends Error {
  readonly code = 'pay.deposit_address_import_invalid';
  constructor(detail: string) {
    super(`pay.deposit_address_import_invalid: ${detail}`);
    this.name = 'DepositAddressImportError';
  }
}

export interface DepositAddressStore {
  get(chainId: number, paymentId: string, assetId: string): Promise<DepositAddressRecord | null>;
  getByAddress(chainId: number, address: string): Promise<DepositAddressRecord | null>;
  claim(input: ClaimDepositAddressInput): Promise<ClaimDepositAddressResult>;
  importVerified(input: ImportVerifiedDepositAddressInput): Promise<AssignedDepositAddressRecord>;
  markUnavailable(input: MarkUnavailableDepositAddressInput): Promise<UnavailableDepositAddressRecord>;
}

function normaliseAddress(raw: string): Address {
  if (!isAddress(raw)) throw new DepositAddressImportError(`invalid EVM address: ${raw}`);
  return getAddress(raw);
}

function validateIdentityInput(input: { chainId: number; paymentId: string; assetId: string }): void {
  if (!Number.isInteger(input.chainId) || input.chainId <= 0) {
    throw new DepositAddressImportError(`chainId must be a positive integer (got ${input.chainId})`);
  }
  if (!input.paymentId.trim()) throw new DepositAddressImportError('paymentId must be non-blank');
  if (!input.assetId.trim()) throw new DepositAddressImportError('assetId must be non-blank');
}

function validateAssignedFields(input: ClaimDepositAddressInput): { address: Address; path: string } {
  validateIdentityInput(input);
  const address = normaliseAddress(input.address);
  if (input.derivationIndex < 0n) {
    throw new DepositAddressImportError(`derivationIndex must be non-negative (got ${input.derivationIndex})`);
  }
  const path = input.derivationPath.trim();
  if (!path) throw new DepositAddressImportError('derivationPath must be non-blank');
  return { address, path };
}

function paymentSlotKey(chainId: number, paymentId: string, assetId: string): string {
  return `${chainId}\0${paymentId}\0${assetId}`;
}

function addressSlotKey(chainId: number, address: string): string {
  return `${chainId}\0${address.toLowerCase()}`;
}

function pathSlotKey(chainId: number, path: string): string {
  return `${chainId}\0${path}`;
}

/** Single-process in-memory store for unit tests and local runners. */
export class MemoryDepositAddressStore implements DepositAddressStore {
  private readonly byPayment = new Map<string, DepositAddressRecord>();
  private readonly byAddress = new Map<string, DepositAddressRecord>();
  private readonly byPath = new Map<string, DepositAddressRecord>();

  async get(chainId: number, paymentId: string, assetId: string): Promise<DepositAddressRecord | null> {
    return this.byPayment.get(paymentSlotKey(chainId, paymentId, assetId)) ?? null;
  }

  async getByAddress(chainId: number, address: string): Promise<DepositAddressRecord | null> {
    if (!isAddress(address)) return null;
    return this.byAddress.get(addressSlotKey(chainId, address)) ?? null;
  }

  async claim(input: ClaimDepositAddressInput): Promise<ClaimDepositAddressResult> {
    const { address, path } = validateAssignedFields(input);
    const pKey = paymentSlotKey(input.chainId, input.paymentId, input.assetId);
    const existing = this.byPayment.get(pKey);
    if (existing) {
      return existing.status === 'assigned' ? { kind: 'assigned', record: existing } : { kind: 'unavailable', record: existing };
    }

    const addrOwner = this.byAddress.get(addressSlotKey(input.chainId, address));
    if (addrOwner) {
      return { kind: 'address_taken', owner: { paymentId: addrOwner.paymentId, assetId: addrOwner.assetId } };
    }
    const pathOwner = this.byPath.get(pathSlotKey(input.chainId, path));
    if (pathOwner) {
      return { kind: 'address_taken', owner: { paymentId: pathOwner.paymentId, assetId: pathOwner.assetId } };
    }

    const record: AssignedDepositAddressRecord = {
      status: 'assigned',
      origin: 'derived',
      chainId: input.chainId,
      paymentId: input.paymentId,
      assetId: input.assetId,
      address,
      derivationIndex: input.derivationIndex,
      derivationPath: path,
    };
    this.byPayment.set(pKey, record);
    this.byAddress.set(addressSlotKey(input.chainId, address), record);
    this.byPath.set(pathSlotKey(input.chainId, path), record);
    return { kind: 'assigned', record };
  }

  async importVerified(input: ImportVerifiedDepositAddressInput): Promise<AssignedDepositAddressRecord> {
    const { address, path } = validateAssignedFields(input);
    const pKey = paymentSlotKey(input.chainId, input.paymentId, input.assetId);
    const existing = this.byPayment.get(pKey);

    if (existing) {
      if (existing.status === 'assigned') {
        if (
          existing.address.toLowerCase() === address.toLowerCase() &&
          existing.derivationIndex === input.derivationIndex &&
          existing.derivationPath === path
        ) {
          return existing;
        }
        throw new DepositAddressImportError(`assignment for ${input.paymentId}/${input.assetId} already exists with different identity`);
      }
      if (existing.address !== null && existing.address.toLowerCase() !== address.toLowerCase()) {
        throw new DepositAddressImportError(
          `unavailable record for ${input.paymentId}/${input.assetId} holds address ${existing.address}, not ${address}`,
        );
      }
    }

    const addrOwner = this.byAddress.get(addressSlotKey(input.chainId, address));
    if (addrOwner && (addrOwner.paymentId !== input.paymentId || addrOwner.assetId !== input.assetId)) {
      throw new DepositAddressImportError(`address ${address} is already bound to ${addrOwner.paymentId}/${addrOwner.assetId}`);
    }
    const pathOwner = this.byPath.get(pathSlotKey(input.chainId, path));
    if (pathOwner && (pathOwner.paymentId !== input.paymentId || pathOwner.assetId !== input.assetId)) {
      throw new DepositAddressImportError(`derivation path ${path} is already bound to ${pathOwner.paymentId}/${pathOwner.assetId}`);
    }

    const record: AssignedDepositAddressRecord = {
      status: 'assigned',
      origin: 'imported',
      chainId: input.chainId,
      paymentId: input.paymentId,
      assetId: input.assetId,
      address,
      derivationIndex: input.derivationIndex,
      derivationPath: path,
    };
    this.byPayment.set(pKey, record);
    this.byAddress.set(addressSlotKey(input.chainId, address), record);
    this.byPath.set(pathSlotKey(input.chainId, path), record);
    return record;
  }

  async markUnavailable(input: MarkUnavailableDepositAddressInput): Promise<UnavailableDepositAddressRecord> {
    validateIdentityInput(input);
    const address = input.address ? normaliseAddress(input.address) : null;
    const pKey = paymentSlotKey(input.chainId, input.paymentId, input.assetId);
    const existing = this.byPayment.get(pKey);

    if (existing) {
      if (existing.status === 'assigned') {
        throw new DepositAddressImportError(`cannot mark assigned deposit address ${input.paymentId}/${input.assetId} as unavailable`);
      }
      if (existing.address !== null) {
        if (address !== null && existing.address.toLowerCase() !== address.toLowerCase()) {
          throw new DepositAddressImportError(
            `unavailable record for ${input.paymentId}/${input.assetId} already reserves ${existing.address}`,
          );
        }
        return existing;
      }
      if (address === null) return existing;
    }

    if (address !== null) {
      const addrOwner = this.byAddress.get(addressSlotKey(input.chainId, address));
      if (addrOwner && (addrOwner.paymentId !== input.paymentId || addrOwner.assetId !== input.assetId)) {
        throw new DepositAddressImportError(`address ${address} is already bound to ${addrOwner.paymentId}/${addrOwner.assetId}`);
      }
    }

    const record: UnavailableDepositAddressRecord = {
      status: 'unavailable',
      origin: 'unverifiable',
      chainId: input.chainId,
      paymentId: input.paymentId,
      assetId: input.assetId,
      address,
      derivationIndex: null,
      derivationPath: null,
    };
    this.byPayment.set(pKey, record);
    if (address !== null) {
      this.byAddress.set(addressSlotKey(input.chainId, address), record);
    }
    return record;
  }
}

export type DepositAddressSql = {
  (strings: TemplateStringsArray, ...values: ReadonlyArray<string | number | null>): Promise<readonly unknown[]>;
};

const DepositAddressRowSchema = z.object({
  chain_id: z.union([z.number(), z.string()]).transform(Number),
  payment_id: z.string(),
  asset_id: z.string(),
  address: z.string().nullable(),
  derivation_index: z.union([z.string(), z.number()]).nullable(),
  derivation_path: z.string().nullable(),
  status: z.enum(['assigned', 'unavailable']),
  origin: z.enum(['derived', 'imported', 'unverifiable']),
});

const OwnerRowSchema = z.object({
  payment_id: z.string(),
  asset_id: z.string(),
});

const PgErrorSchema = z.object({
  code: z.string().optional(),
  constraint_name: z.string().optional(),
});

function rowToRecord(row: z.infer<typeof DepositAddressRowSchema>): DepositAddressRecord {
  if (row.status === 'assigned') {
    if (!row.address || row.derivation_index === null || !row.derivation_path) {
      throw new Error(`corrupt assigned deposit address row for ${row.payment_id}/${row.asset_id}`);
    }
    return {
      status: 'assigned',
      origin: row.origin === 'imported' ? 'imported' : 'derived',
      chainId: row.chain_id,
      paymentId: row.payment_id,
      assetId: row.asset_id,
      address: getAddress(row.address),
      derivationIndex: BigInt(row.derivation_index),
      derivationPath: row.derivation_path,
    };
  }
  return {
    status: 'unavailable',
    origin: 'unverifiable',
    chainId: row.chain_id,
    paymentId: row.payment_id,
    assetId: row.asset_id,
    address: row.address ? getAddress(row.address) : null,
    derivationIndex: null,
    derivationPath: null,
  };
}

function expectAssigned(row: z.infer<typeof DepositAddressRowSchema>): AssignedDepositAddressRecord {
  const record = rowToRecord(row);
  if (record.status !== 'assigned') {
    throw new DepositAddressImportError(`expected assigned deposit address row for ${row.payment_id}/${row.asset_id}`);
  }
  return record;
}

function expectUnavailable(row: z.infer<typeof DepositAddressRowSchema>): UnavailableDepositAddressRecord {
  const record = rowToRecord(row);
  if (record.status !== 'unavailable') {
    throw new DepositAddressImportError(`expected unavailable deposit address row for ${row.payment_id}/${row.asset_id}`);
  }
  return record;
}

function parsePgError(err: unknown): { code?: string; constraint_name?: string } {
  const parsed = PgErrorSchema.safeParse(err);
  return parsed.success ? parsed.data : {};
}

/**
 * Postgres-backed durable deposit address journal (`pay.crypto_deposit_addresses`).
 *
 * Uses primary key `(chain_id, payment_id, asset_id)` plus unique indexes on
 * `(chain_id, lower(address))` and `(chain_id, derivation_path)` so concurrent
 * replicas converge on one assignment for the same payment and never hand one
 * address to two payments.
 */
export class PostgresDepositAddressStore implements DepositAddressStore {
  constructor(private readonly sql: DepositAddressSql) {}

  async get(chainId: number, paymentId: string, assetId: string): Promise<DepositAddressRecord | null> {
    const rows = DepositAddressRowSchema.array().parse(
      await this.sql`
        SELECT chain_id, payment_id, asset_id, address, derivation_index::text, derivation_path, status, origin
          FROM pay.crypto_deposit_addresses
         WHERE chain_id = ${chainId}
           AND payment_id = ${paymentId}
           AND asset_id = ${assetId}
      `,
    );
    return rows[0] ? rowToRecord(rows[0]) : null;
  }

  async getByAddress(chainId: number, address: string): Promise<DepositAddressRecord | null> {
    if (!isAddress(address)) return null;
    const rows = DepositAddressRowSchema.array().parse(
      await this.sql`
        SELECT chain_id, payment_id, asset_id, address, derivation_index::text, derivation_path, status, origin
          FROM pay.crypto_deposit_addresses
         WHERE chain_id = ${chainId}
           AND lower(address) = ${address.toLowerCase()}
      `,
    );
    return rows[0] ? rowToRecord(rows[0]) : null;
  }

  async claim(input: ClaimDepositAddressInput): Promise<ClaimDepositAddressResult> {
    const { address, path } = validateAssignedFields(input);
    try {
      const inserted = DepositAddressRowSchema.array().parse(
        await this.sql`
          INSERT INTO pay.crypto_deposit_addresses (
            chain_id, payment_id, asset_id, address, derivation_index, derivation_path, status, origin
          ) VALUES (
            ${input.chainId}, ${input.paymentId}, ${input.assetId},
            ${address}, ${input.derivationIndex.toString()}::bigint, ${path},
            'assigned', 'derived'
          )
          ON CONFLICT (chain_id, payment_id, asset_id) DO NOTHING
          RETURNING chain_id, payment_id, asset_id, address, derivation_index::text, derivation_path, status, origin
        `,
      );
      if (inserted[0]) {
        const rec = rowToRecord(inserted[0]);
        if (rec.status === 'assigned') return { kind: 'assigned', record: rec };
        return { kind: 'unavailable', record: rec };
      }
    } catch (err) {
      if (parsePgError(err).code === '23505') {
        const existing = await this.get(input.chainId, input.paymentId, input.assetId);
        if (existing) {
          return existing.status === 'assigned' ? { kind: 'assigned', record: existing } : { kind: 'unavailable', record: existing };
        }
        const byAddr = await this.getByAddress(input.chainId, address);
        if (byAddr) {
          return { kind: 'address_taken', owner: { paymentId: byAddr.paymentId, assetId: byAddr.assetId } };
        }
        const byPath = OwnerRowSchema.array().parse(
          await this.sql`
            SELECT payment_id, asset_id
              FROM pay.crypto_deposit_addresses
             WHERE chain_id = ${input.chainId} AND derivation_path = ${path}
          `,
        );
        if (byPath[0]) {
          return { kind: 'address_taken', owner: { paymentId: byPath[0].payment_id, assetId: byPath[0].asset_id } };
        }
        return { kind: 'address_taken', owner: { paymentId: 'unknown', assetId: input.assetId } };
      }
      throw err;
    }

    const existing = await this.get(input.chainId, input.paymentId, input.assetId);
    if (!existing) {
      throw new Error(`deposit address claim for ${input.paymentId}/${input.assetId} neither inserted nor found existing row`);
    }
    return existing.status === 'assigned' ? { kind: 'assigned', record: existing } : { kind: 'unavailable', record: existing };
  }

  async importVerified(input: ImportVerifiedDepositAddressInput): Promise<AssignedDepositAddressRecord> {
    const { address, path } = validateAssignedFields(input);
    try {
      const inserted = DepositAddressRowSchema.array().parse(
        await this.sql`
          INSERT INTO pay.crypto_deposit_addresses (
            chain_id, payment_id, asset_id, address, derivation_index, derivation_path, status, origin
          ) VALUES (
            ${input.chainId}, ${input.paymentId}, ${input.assetId},
            ${address}, ${input.derivationIndex.toString()}::bigint, ${path},
            'assigned', 'imported'
          )
          ON CONFLICT (chain_id, payment_id, asset_id) DO NOTHING
          RETURNING chain_id, payment_id, asset_id, address, derivation_index::text, derivation_path, status, origin
        `,
      );
      if (inserted[0]) {
        return expectAssigned(inserted[0]);
      }

      const upgraded = DepositAddressRowSchema.array().parse(
        await this.sql`
          UPDATE pay.crypto_deposit_addresses
             SET address = ${address},
                 derivation_index = ${input.derivationIndex.toString()}::bigint,
                 derivation_path = ${path},
                 status = 'assigned',
                 origin = 'imported',
                 updated_at = now()
           WHERE chain_id = ${input.chainId}
             AND payment_id = ${input.paymentId}
             AND asset_id = ${input.assetId}
             AND status = 'unavailable'
             AND (address IS NULL OR lower(address) = ${address.toLowerCase()})
          RETURNING chain_id, payment_id, asset_id, address, derivation_index::text, derivation_path, status, origin
        `,
      );
      if (upgraded[0]) {
        return expectAssigned(upgraded[0]);
      }
    } catch (err) {
      const pgErr = parsePgError(err);
      if (pgErr.code === '23505' || pgErr.code === '23001') {
        throw new DepositAddressImportError(
          `cannot import verified deposit address for ${input.paymentId}/${input.assetId} (${pgErr.constraint_name ?? pgErr.code})`,
        );
      }
      throw err;
    }

    const existing = await this.get(input.chainId, input.paymentId, input.assetId);
    if (
      existing?.status === 'assigned' &&
      existing.address.toLowerCase() === address.toLowerCase() &&
      existing.derivationIndex === input.derivationIndex &&
      existing.derivationPath === path
    ) {
      return existing;
    }
    throw new DepositAddressImportError(`assignment for ${input.paymentId}/${input.assetId} already exists with different identity`);
  }

  async markUnavailable(input: MarkUnavailableDepositAddressInput): Promise<UnavailableDepositAddressRecord> {
    validateIdentityInput(input);
    const address = input.address ? normaliseAddress(input.address) : null;
    try {
      const inserted = DepositAddressRowSchema.array().parse(
        await this.sql`
          INSERT INTO pay.crypto_deposit_addresses (
            chain_id, payment_id, asset_id, address, derivation_index, derivation_path, status, origin
          ) VALUES (
            ${input.chainId}, ${input.paymentId}, ${input.assetId},
            ${address}, NULL, NULL,
            'unavailable', 'unverifiable'
          )
          ON CONFLICT (chain_id, payment_id, asset_id) DO NOTHING
          RETURNING chain_id, payment_id, asset_id, address, derivation_index::text, derivation_path, status, origin
        `,
      );
      if (inserted[0]) {
        return expectUnavailable(inserted[0]);
      }

      if (address !== null) {
        const filled = DepositAddressRowSchema.array().parse(
          await this.sql`
            UPDATE pay.crypto_deposit_addresses
               SET address = ${address}, updated_at = now()
             WHERE chain_id = ${input.chainId}
               AND payment_id = ${input.paymentId}
               AND asset_id = ${input.assetId}
               AND status = 'unavailable'
               AND address IS NULL
            RETURNING chain_id, payment_id, asset_id, address, derivation_index::text, derivation_path, status, origin
          `,
        );
        if (filled[0]) {
          return expectUnavailable(filled[0]);
        }
      }
    } catch (err) {
      const pgErr = parsePgError(err);
      if (pgErr.code === '23505' || pgErr.code === '23001') {
        throw new DepositAddressImportError(`cannot mark ${input.paymentId}/${input.assetId} unavailable: address or row conflict`);
      }
      throw err;
    }

    const existing = await this.get(input.chainId, input.paymentId, input.assetId);
    if (!existing) {
      throw new DepositAddressImportError(`could not persist unavailable record for ${input.paymentId}/${input.assetId}`);
    }
    if (existing.status === 'assigned') {
      throw new DepositAddressImportError(`cannot mark assigned deposit address ${input.paymentId}/${input.assetId} as unavailable`);
    }
    if (address !== null && existing.address !== null && existing.address.toLowerCase() !== address.toLowerCase()) {
      throw new DepositAddressImportError(
        `unavailable record for ${input.paymentId}/${input.assetId} already reserves ${existing.address}`,
      );
    }
    return existing;
  }
}
