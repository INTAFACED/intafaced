import { boolean, integer, numeric, pgSchema, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, tstz, updatedAt } from '@intafaced/db/drizzle';

export const protocol = pgSchema('protocol');

export const smartAccounts = protocol.table(
  'smart_accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull(),
    chainId: integer('chain_id').notNull(),
    address: text('address').notNull(),
    owner: text('owner').notNull(),
    userSalt: text('user_salt').notNull(),
    deployed: boolean('deployed').notNull().default(false),
    deployedAt: tstz('deployed_at'),
    deployedGenesisHash: text('deployed_genesis_hash'),
    verifiedAt: tstz('verified_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('smart_accounts_chain_address_idx').on(t.chainId, t.address),
    uniqueIndex('smart_accounts_owner_salt_idx').on(t.chainId, t.owner, t.userSalt),
  ],
);

export const sessionKeys = protocol.table(
  'session_keys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => smartAccounts.id, { onDelete: 'cascade' }),
    sessionKey: text('session_key').notNull(),
    specHash: text('spec_hash').notNull(),
    validAfter: tstz('valid_after').notNull(),
    validUntil: tstz('valid_until').notNull(),
    spendLimitWei: numeric('spend_limit_wei', { precision: 78, scale: 0 }).notNull(),
    targets: text('targets').array().notNull().default([]),
    selectors: text('selectors').array().notNull().default([]),
    revoked: boolean('revoked').notNull().default(false),
    revokedAt: tstz('revoked_at'),
    grantedTxHash: text('granted_tx_hash'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('session_keys_account_key_hash_idx').on(t.accountId, t.sessionKey, t.specHash)],
);

export type SmartAccountRow = typeof smartAccounts.$inferSelect;
export type SessionKeyRow = typeof sessionKeys.$inferSelect;
