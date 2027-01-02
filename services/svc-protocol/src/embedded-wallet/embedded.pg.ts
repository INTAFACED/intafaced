import type { Sql } from 'postgres';
import {
  embeddedWalletKey,
  type EmbeddedWalletProviderId,
  type ProtocolEmbeddedWalletBackedUp,
} from '@intafaced/contracts/protocol-embedded-wallet';
import { getAddress } from 'viem';
import { z } from 'zod';
import {
  EMBEDDED_WALLET_MISMATCH,
  EmbeddedWalletRefusedError,
  backedUp,
  type EmbeddedWalletRow,
  type EmbeddedWalletStore,
  type SecondWalletStore,
} from './embedded.js';

type Row = {
  user_id: string;
  idempotency_key: string;
  provider: string;
  provider_wallet_id: string;
  address: string;
  test: boolean;
  credential_id: string | null;
  created_at: Date | string;
  backed_up_at: Date | string | null;
  passkeys: unknown;
  key_out_at: Date | string | null;
  unsaid_at: Date | string | null;
  mail_back_at: Date | string | null;
};
const iso = (at: Date | null | undefined): string | null => at?.toISOString() ?? null;
const passkeysSchema = z.array(z.object({ credentialId: z.string(), synced: z.boolean().nullable() }));
function passkeysFrom(raw: unknown) {
  const passkeys = passkeysSchema.parse(raw);
  return passkeys.length ? { passkeys } : {};
}

const toRow = (r: Row): EmbeddedWalletRow => ({
  userId: r.user_id,
  idempotencyKey: r.idempotency_key,
  provider: r.provider as EmbeddedWalletProviderId,
  providerWalletId: r.provider_wallet_id,
  address: getAddress(r.address),
  test: r.test,
  ...(r.credential_id === null ? {} : { credentialId: r.credential_id }),
  createdAt: new Date(r.created_at),
  ...(r.backed_up_at === null ? {} : { backedUpAt: new Date(r.backed_up_at) }),
  ...passkeysFrom(r.passkeys),
  ...(r.key_out_at === null ? {} : { keyOutAt: new Date(r.key_out_at) }),
  ...(r.unsaid_at === null ? {} : { unsaidAt: new Date(r.unsaid_at) }),
  ...(r.mail_back_at === null ? {} : { mailBackAt: new Date(r.mail_back_at) }),
});

function pgError(err: unknown): { code: string | undefined; constraint_name: string | undefined } {
  if (typeof err !== 'object' || err === null) return { code: undefined, constraint_name: undefined };
  return {
    code: 'code' in err && typeof err.code === 'string' ? err.code : undefined,
    constraint_name: 'constraint_name' in err && typeof err.constraint_name === 'string' ? err.constraint_name : undefined,
  };
}

export class PostgresEmbeddedWalletStore implements EmbeddedWalletStore {
  constructor(private readonly sql: Sql) {}

  sharesSql(sql: Sql): boolean {
    return this.sql === sql;
  }

  async find(userId: string): Promise<EmbeddedWalletRow | null> {
    const [row] = await this.sql<Row[]>`
      SELECT user_id, idempotency_key, provider, provider_wallet_id, address, test, credential_id, created_at, backed_up_at, passkeys, key_out_at, unsaid_at, mail_back_at
      FROM protocol.embedded_wallets WHERE user_id = ${userId}`;
    return row ? toRow(row) : null;
  }

  async insert(input: EmbeddedWalletRow): Promise<{ row: EmbeddedWalletRow; created: boolean }> {
    let inserted: Row | undefined;
    try {
      [inserted] = await this.sql<Row[]>`
      INSERT INTO protocol.embedded_wallets (idempotency_key, user_id, provider, provider_wallet_id, address, test, credential_id, created_at, passkeys)
      VALUES (${input.idempotencyKey}, ${input.userId}, ${input.provider}, ${input.providerWalletId}, ${getAddress(input.address)},
              ${input.test}, ${input.credentialId ?? null}, ${input.createdAt.toISOString()},
              ${JSON.stringify(input.passkeys ?? [])}::text::jsonb)
      ON CONFLICT (idempotency_key) DO NOTHING
      RETURNING user_id, idempotency_key, provider, provider_wallet_id, address, test, credential_id, created_at, backed_up_at, passkeys, key_out_at, unsaid_at, mail_back_at`;
    } catch (err) {
      const { code, constraint_name } = pgError(err);
      const lost =
        code === '23505' && (constraint_name === 'embedded_wallets_user_idx' || constraint_name === 'embedded_wallets_provider_wallet_idx');
      if (!lost) throw err;
      const won = await this.find(input.userId);
      if (won) return { row: won, created: false };
      if (constraint_name === 'embedded_wallets_provider_wallet_idx')
        throw new EmbeddedWalletRefusedError(
          EMBEDDED_WALLET_MISMATCH,
          'Your wallet provider returned a wallet already recorded for someone else, so nothing was recorded.',
        );
      throw err;
    }
    if (inserted) return { row: toRow(inserted), created: true };
    const existing = await this.find(input.userId);
    if (!existing) throw new Error('protocol.embedded_wallets refused the row but holds none for this person');
    return { row: existing, created: false };
  }

  async markBackedUp(userId: string, at: Date, what?: ProtocolEmbeddedWalletBackedUp): Promise<EmbeddedWalletRow | null> {
    await this.sql.begin(async (tx) => {
      const [held] = await tx<Row[]>`
        SELECT user_id, idempotency_key, provider, provider_wallet_id, address, test, credential_id, created_at, backed_up_at,
               passkeys, key_out_at, unsaid_at, mail_back_at
        FROM protocol.embedded_wallets WHERE user_id = ${userId} FOR UPDATE`;
      if (!held) return;
      const now = backedUp(toRow(held), at, what);
      await tx`
        UPDATE protocol.embedded_wallets
        SET credential_id = ${now.credentialId ?? null}, passkeys = ${JSON.stringify(now.passkeys)}::text::jsonb, backed_up_at = ${iso(now.backedUpAt)},
            key_out_at = ${iso(now.keyOutAt)}, unsaid_at = ${iso(now.unsaidAt)}, mail_back_at = ${iso(now.mailBackAt)}
        WHERE user_id = ${userId}`;
    });
    return this.find(userId);
  }

  async paidFor(): Promise<number> {
    const [row] = await this.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM protocol.embedded_wallets WHERE NOT test`;
    if (!row) throw new Error('protocol.embedded_wallets could not be counted');
    return row.n;
  }
}

type SecondRow = Pick<Row, 'user_id' | 'provider_wallet_id' | 'address' | 'created_at'>;
const toSecond = (r: SecondRow): EmbeddedWalletRow =>
  toRow({
    ...r,
    idempotency_key: embeddedWalletKey(r.user_id),
    provider: 'test',
    test: true,
    credential_id: null,
    backed_up_at: null,
    passkeys: [],
    key_out_at: null,
    unsaid_at: null,
    mail_back_at: null,
  });

/** In a table of its own: a wallet that opens with a passkey stays exactly as it was recorded. */
export function postgresSecondWallets(sql: Sql): SecondWalletStore {
  const find = async (userId: string): Promise<EmbeddedWalletRow | null> => {
    const [row] = await sql<SecondRow[]>`
      SELECT user_id, provider_wallet_id, address, created_at FROM protocol.second_wallets WHERE user_id = ${userId}`;
    return row ? toSecond(row) : null;
  };
  return {
    find,
    async insert(input) {
      if (!input.test || input.provider !== 'test') throw new Error('only a TEST wallet stands beside one that opens with a passkey');
      let inserted: SecondRow | undefined;
      try {
        [inserted] = await sql<SecondRow[]>`
        INSERT INTO protocol.second_wallets (user_id, provider_wallet_id, address, created_at)
        VALUES (${input.userId}, ${input.providerWalletId}, ${getAddress(input.address)}, ${input.createdAt.toISOString()})
        ON CONFLICT (user_id) DO NOTHING
        RETURNING user_id, provider_wallet_id, address, created_at`;
      } catch (err) {
        const { code, constraint_name } = pgError(err);
        const lost =
          code === '23505' && (constraint_name === 'second_wallets_pkey' || constraint_name === 'second_wallets_provider_wallet_key');
        if (!lost) throw err;
        const won = await find(input.userId);
        if (won) return { row: won, created: false };
        if (constraint_name === 'second_wallets_provider_wallet_key')
          throw new EmbeddedWalletRefusedError(
            EMBEDDED_WALLET_MISMATCH,
            'Your wallet provider returned a wallet already recorded for someone else, so nothing was recorded.',
          );
        throw err;
      }
      if (inserted) return { row: toSecond(inserted), created: true };
      const row = await find(input.userId);
      if (!row) throw new Error('protocol.second_wallets refused the row but holds none for this person');
      return { row, created: false };
    },
  };
}
