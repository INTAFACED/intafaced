import { z } from 'zod';
import { edgeEnvSchema, loadEnv, s2sEnvSchema, serviceEnvSchema } from '@intafaced/config';
import { parseMinReserveUsd, parseUsdTokens } from './amm/prices.js';

const evmAddress = z.string().regex(/^0x[0-9a-fA-F]{40}$/, 'must be a 20-byte hex address');
const evmAddressDefaultZero = z.preprocess(
  (value) => (value === '' ? undefined : value),
  evmAddress.default('0x0000000000000000000000000000000000000000'),
);

const blankIsUnset = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((value) => (typeof value === 'string' && value.trim() === '' ? undefined : value), schema);

const schema = serviceEnvSchema
  .merge(edgeEnvSchema)
  .merge(s2sEnvSchema)
  .merge(
    z.object({
      SERVICE_NAME: z.string().default('svc-protocol'),
      HTTP_PORT: z.coerce.number().int().default(4004),

      PROTOCOL_CHAIN_ID: z.preprocess(
        (value) => {
          if (value === undefined || value === null) return undefined;
          if (typeof value === 'string' && value.trim() === '') return undefined;
          if (typeof value === 'string') {
            const n = Number(value.trim());
            return Number.isFinite(n) ? n : value;
          }
          return value;
        },
        z
          .number({
            error: (issue) =>
              issue.input === undefined
                ? 'PROTOCOL_CHAIN_ID is unset — will not echo Anvil 31337 as live'
                : 'PROTOCOL_CHAIN_ID must be a positive integer (blank/unset must not echo Anvil 31337 as live)',
          })
          .int()
          .positive(),
      ),
      /**
       * EVM JSON-RPC endpoint. No default.
       *
       * Compose used to interpolate `:-http://evm:8545` while this schema
       * defaulted `http://localhost:8545` — a blank host invented a chain.
       * Blank/unset refuse boot. Owner may set `http://evm:8545` (or any RPC)
       * explicitly. This mill does not invent an endpoint.
       */
      PROTOCOL_RPC_URL: z.preprocess(
        (value) => {
          if (value === undefined || value === null) return undefined;
          if (typeof value === 'string' && value.trim() === '') return undefined;
          return typeof value === 'string' ? value.trim() : value;
        },
        z
          .string({
            error: (issue) =>
              issue.input === undefined
                ? 'PROTOCOL_RPC_URL is unset — will not invent http://evm:8545 as live'
                : 'PROTOCOL_RPC_URL must be a non-empty RPC URL (blank/unset must not invent http://evm:8545 as live)',
          })
          .url(),
      ),

      PROTOCOL_ENTRYPOINT_ADDRESS: z.preprocess(
        (value) => {
          if (value === undefined || value === null) return undefined;
          if (typeof value === 'string' && value.trim() === '') return undefined;
          return typeof value === 'string' ? value.trim() : value;
        },
        z
          .string({
            error: (issue) =>
              issue.input === undefined
                ? 'PROTOCOL_ENTRYPOINT_ADDRESS is unset — will not publish Ethereum EntryPoint 0x0000000071727De22E5E9d8BAf0edAc6f37da032 as this venue'
                : 'PROTOCOL_ENTRYPOINT_ADDRESS must be a 20-byte hex address (blank/unset must not invent Ethereum EntryPoint as this venue)',
          })
          .regex(/^0x[0-9a-fA-F]{40}$/, 'must be a 20-byte hex address'),
      ),
      PROTOCOL_FACTORY_ADDRESS: evmAddressDefaultZero,
      PROTOCOL_IMPLEMENTATION_ADDRESS: evmAddressDefaultZero,
      PROTOCOL_AMM_FACTORY_ADDRESS: evmAddressDefaultZero,
      /** The post-quantum account (J-wallet-27): the PqAccountFactory on PROTOCOL_CHAIN_ID, and the relayer a person's signed turn-on is handed to (it sends it and pays the gas; this service holds no key). NO DEFAULTS: either one blank, or a mainnet chain, and turning it on refuses `protocol.pq_account_unset`. Set them only where the signing page is served on the app's `sign.` host. */
      PROTOCOL_PQ_FACTORY_ADDRESS: evmAddressDefaultZero,
      PROTOCOL_PQ_RELAY_URL: blankIsUnset(z.string().url().optional()),
      /** The post-quantum account relayer's cap on sends in one UTC day, the platform's whole; one person may take a tenth of it (src/pq-account/relay-cap.ts). The owner's setting, NO DEFAULT: blank and the account is not set up (`protocol.pq_account_unset`); past the cap a send refuses `protocol.pq_relay_spent` and the relayer is not asked. */
      PROTOCOL_PQ_RELAY_SENDS_PER_DAY: blankIsUnset(z.string().max(16).optional()),
      /** The sovereign P2P escrow (RC-p2p-01): the SovereignEscrow contract on PROTOCOL_CHAIN_ID that holds a seller's tokens for one P2P order. NO DEFAULT: zero refuses `protocol.escrow_not_deployed` and the contract escrow is not offered. */
      PROTOCOL_P2P_ESCROW_ADDRESS: evmAddressDefaultZero,
      /** The support judge (EscrowJudge) each P2P escrow deal names as arbiter. It rules only when two of its judges sign, so no one person decides. NO DEFAULT: zero, or a contract that does not judge PROTOCOL_P2P_ESCROW_ADDRESS, refuses `protocol.escrow_judge_unset` and the contract escrow is not offered. */
      PROTOCOL_P2P_ESCROW_JUDGE_ADDRESS: evmAddressDefaultZero,
      /** The reference tokens a USD price is read against, each counted as one US dollar (D-swap-11): comma-separated addresses on PROTOCOL_CHAIN_ID. NO DEFAULT: blank refuses `protocol.price_settings_unset`. */
      PROTOCOL_PRICE_USD_TOKENS: z
        .string()
        .default('')
        .refine((raw) => raw.trim() === '' || parseUsdTokens(raw) !== null, 'PROTOCOL_PRICE_USD_TOKENS must be blank or addresses')
        .transform(parseUsdTokens),
      /** The reliability filter: the least a pool must hold on its priced side, in whole US dollars, for its price to be shown. NO DEFAULT: blank refuses `protocol.price_settings_unset`. */
      PROTOCOL_PRICE_MIN_RESERVE_USD: z
        .string()
        .default('')
        .refine(
          (raw) => raw.trim() === '' || parseMinReserveUsd(raw) !== null,
          'PROTOCOL_PRICE_MIN_RESERVE_USD must be blank or whole US dollars above 0',
        )
        .transform(parseMinReserveUsd),

      PROTOCOL_BUNDLER_URL: z.string().url().optional(),

      /** The sanctions representation a wallet signs once before its first signing action (D-developer-compliance-03).
       * NO DEFAULT compliance.representation_unset */
      PROTOCOL_REPRESENTATION_VERSION: blankIsUnset(
        z
          .string()
          .max(64)
          .regex(/^[A-Za-z0-9._-]+$/, 'letters, digits, dot, dash or underscore')
          .optional(),
      ),
      PROTOCOL_REPRESENTATION_TEXT: blankIsUnset(z.string().max(4000).optional()),

      /** The wallet session that opens the address book (D-portfolio-wallet-03, src/address-book/session.ts). NO DEFAULT for any of the three: blank refuses `protocol.wallet_session_unset` and no book opens. */
      PROTOCOL_WALLET_SESSION_SECRET: blankIsUnset(z.string().optional()),
      PROTOCOL_WALLET_SESSION_TTL_SECONDS: blankIsUnset(z.coerce.number().int().min(60).max(86_400).optional()),
      PROTOCOL_WALLET_SESSION_ORIGINS: blankIsUnset(z.string().max(2000).optional()),
      /** The venue wallet connection (J-wallet-09, src/venue-wallet/connection.ts). Owner settings, NO DEFAULT:
       * NO DEFAULT protocol.venue_connection_ttl_unset protocol.wallet_sanctions_unset */
      PROTOCOL_VENUE_CONNECTION_TTL_SECONDS: blankIsUnset(z.string().max(64).optional()),
      PROTOCOL_VENUE_CHAIN_ID: blankIsUnset(z.coerce.number().int().positive().optional()),
      PROTOCOL_WALLET_SANCTIONS: blankIsUnset(z.string().max(100_000).optional()),
      /** The embedded self-custody wallet's provider (J-wallet-22, src/embedded-wallet/provider.ts). The owner's setting, NO DEFAULT: blank refuses `wallet.embedded_provider_unset` and no wallet is made. `turnkey` is the owner's provider, reached through svc-identity at IDENTITY_URL below; `privy` is known but unwired in this build (`wallet.embedded_provider_unwired`). `TEST:test` is the labelled TEST provider, refused at boot outside APP_ENV dev or test; it needs the TEST provider's loopback URL below. */
      PROTOCOL_EMBEDDED_WALLET_PROVIDER: blankIsUnset(z.string().max(64).optional()),
      PROTOCOL_EMBEDDED_WALLET_TEST_URL: blankIsUnset(z.string().max(200).optional()),
      /** The nodes a made wallet's own balances are read from, as JSON {"<chainId>": "<node URL>"} (src/embedded-wallet/node-read.ts). The owner's setting, NO DEFAULT: blank refuses every read (`wallet.node_unset`) and a wallet at the owner's provider shows its balances unread. */
      PROTOCOL_WALLET_NODE_URLS: blankIsUnset(z.string().max(4000).optional()),
      /** Where the protected account's contract stands, as JSON {"<chainId>": "<address>"} (src/keeper/where.ts). The owner's setting, NO DEFAULT: blank is switched off. Test networks only: another chain refuses to boot. */
      PROTOCOL_ACCOUNT_KEEPERS: blankIsUnset(z.string().max(1000).optional()),
      /** `on`: whoever opens protected money finds the coins for the network's fee in their wallet (src/keeper/practice.ts). Blank is off. Any chain but one of ours on this machine refuses to boot. */
      PROTOCOL_ACCOUNT_KEEPER_PRACTICE: blankIsUnset(z.enum(['on']).optional()),
      /** The practice exchange lends on coins (the same switch as there), so a loan can be paid back while the account is frozen. */
      PRACTICE_VENUE_LENDS: blankIsUnset(z.enum(['on']).optional()),
      /** The calendar month's (UTC) ceiling on signatures prepared for wallets at the owner's paid provider (src/embedded-wallet/paid-signatures.ts). The owner's setting, NO DEFAULT: blank refuses every one (`wallet.paid_signature_ceiling_unset`); a wallet at the TEST provider is never counted. */
      PROTOCOL_PAID_SIGNATURES_PER_MONTH: blankIsUnset(z.string().max(16).optional()),
      IDENTITY_URL: blankIsUnset(z.string().url().optional()),
      /** svc-ledger, asked right before a protected account pays somebody: payments can be stopped for everybody (src/keeper/while-frozen.ts). NO DEFAULT protocol.stop_unset */
      LEDGER_URL: blankIsUnset(z.string().url().optional()),
      /** svc-trade, asked whether a permission is the one that closes trades in a freeze (src/embedded-wallet/closing-approval.ts). Blank: a freeze lets none through. */
      TRADE_URL: blankIsUnset(z.string().url().optional()),
      PROTOCOL_WALLET_OWNER_READ_SECRET: blankIsUnset(z.string().min(32).optional()),
      /** Opens one question alone: whether this wallet is still connected by this person (src/keeper/wallet-stands.ts). Never the one above: whoever holds that can ask whose any wallet is. */
      PROTOCOL_WALLET_STANDS_READ_SECRET: blankIsUnset(z.string().min(32).optional()),
      INTERNAL_SERVICE_SECRET: blankIsUnset(z.string().min(32).optional()),
      /** Where a person's payments are counted and stopped (svc-money), asked right before a wallet we made signs one (src/embedded-wallet/what-leaves.ts). Blank: nobody is asked. With it PROTOCOL_MONEY_SECRET, the word svc-money knows us by, and PROTOCOL_DOLLARS are needed too. */
      PROTOCOL_MONEY_URL: blankIsUnset(z.string().url().optional()),
      PROTOCOL_MONEY_SECRET: blankIsUnset(z.string().min(32).optional()),
      /** The coin that counts for the day, and where it stays its person's own, as JSON {"chainId", "token", "trading": ["<address>"], "spending": "TEST" | null}. */
      PROTOCOL_DOLLARS: blankIsUnset(z.string().max(4000).optional()),
      INTERNAL_SERVICE_BODY_BIND: z.enum(['accept-both', 'require']).default('accept-both'),
      /** Who pays the network fee of a person's own deposit when their wallet holds none of the chain's gas token (J-wallet-24 #2). The owner's setting, NO DEFAULT: sponsoring gas is INTAFACED's spending, so blank is unset and no sponsored deposit is offered (`wallet.gas_sponsor_unset`). This build pays no one's gas, so any value refuses to boot (src/embedded-wallet/gas-sponsor.ts). */
      PROTOCOL_GAS_SPONSOR: blankIsUnset(z.string().max(64).optional()),
      /** How many contacts one wallet's address book may hold, and how many wallet groups (D-portfolio-wallet-03). Owner settings, NO DEFAULT: blank refuses `protocol.address_book_max_contacts_unset` / `protocol.wallet_groups_max_unset`. */
      PROTOCOL_ADDRESS_BOOK_MAX_CONTACTS: blankIsUnset(z.coerce.number().int().min(1).max(10_000).optional()),
      PROTOCOL_WALLET_GROUPS_MAX: blankIsUnset(z.coerce.number().int().min(1).max(1_000).optional()),

      PROTOCOL_TEST_NETWORKS_REGISTRY: z.string().default(''),

      PROTOCOL_RELAY_ENABLED: z
        .union([z.boolean(), z.string()])
        .default(true)
        .transform((v) => (typeof v === 'boolean' ? v : !['0', 'false', 'off', 'no'].includes(v.toLowerCase()))),

      PROTOCOL_VENUE_VAULT_WRAP: z.string().optional(),
    }),
  );

export { schema };

export const env = loadEnv(schema);
export type Env = typeof env;
