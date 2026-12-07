import { parseFeeTiers } from './liquidity/maths.js';
import { z } from 'zod';
import { edgeEnvSchema, loadEnv, s2sEnvSchema, serviceEnvSchema } from '@intafaced/config';
import { parseMinReserveUsd, parseUsdTokens } from './amm/prices.js';
import { parseSwapSlippageBps } from './amm/slippage.js';
import { parseFeeCapWei } from './amm/fee-levels.js';
import { parseRelayGasLimit } from './amm/fee-relay.js';

/** A whole number of 0 or more, or null when blank or anything else. Never coerces blank to 0. */
function parseWhole(raw: string): number | null {
  const text = raw.trim();
  if (!/^\d{1,9}$/.test(text)) return null;
  return Number(text);
}
/** A whole number above 0, or null. */
function parsePositiveWhole(raw: string): number | null {
  const n = parseWhole(raw);
  return n !== null && n > 0 ? n : null;
}

const evmAddress = z.string().regex(/^0x[0-9a-fA-F]{40}$/, 'must be a 20-byte hex address');
/**
 * Compose `${VAR:-}` injects `''` when the host env is blank. Empty is unset,
 * not Anvil CREATE: the schema default 0x0 applies (paths refuse as not
 * configured). Owner may set a real address explicitly.
 */
const evmAddressDefaultZero = z.preprocess(
  (value) => (value === '' ? undefined : value),
  evmAddress.default('0x0000000000000000000000000000000000000000'),
);

const blankIsUnset = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((value) => (typeof value === 'string' && value.trim() === '' ? undefined : value), schema);

/**
 * Environment for svc-protocol.
 *
 * Note what this service does NOT need, and must never acquire:
 *   · no signing key of any kind. There is no `PRIVATE_KEY` here, because there
 *     is no transaction this service is entitled to originate on a user's
 *     account (§16.10)
 *   · no ledger connection. This plane posts nothing
 *
 * If a future change adds a private key to this file, that change is either
 * wrong or belongs in svc-bridge, which is custodial by design (§17.3).
 *
 * `EDGE_PRINCIPAL_SECRET` is here because this service self-mounts /trpc. It is
 * not a custody key and grants nothing on-chain: it only lets this service tell
 * a principal the edge vouched for from one a caller typed. Most of the surface
 * is permissionless; the registry procedures are not, and they are the reason.
 */
const schema = serviceEnvSchema
  .merge(edgeEnvSchema)
  .merge(s2sEnvSchema)
  .merge(
    z.object({
      SERVICE_NAME: z.string().default('svc-protocol'),
      HTTP_PORT: z.coerce.number().int().default(4004),

      /**
       * The EVM chain the contract suite is deployed to (§17.2 P0: proven rails).
       *
       * No default. 31337 is Anvil; echoing it when the operator never set a
       * chain id makes a fixture look live. Blank/unset refuse boot. Operator
       * may set 31337 explicitly. Pair of INDEXER_CHAIN_ID (#3971).
       */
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

      /**
       * ERC-4337 EntryPoint on THIS venue's chain. No default.
       *
       * Ethereum's v0.7 singleton `0x0000000071727De22E5E9d8BAf0edAc6f37da032`
       * is a public contract we do not own. Echoing it when the operator never
       * named an address publishes that chain's EntryPoint as ours. Blank/unset
       * refuse boot. Operator may set that address explicitly.
       */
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
      /** Constant-product PoolFactory (protocol.amm). Zero until deployed on the target chain. */
      PROTOCOL_AMM_FACTORY_ADDRESS: evmAddressDefaultZero,
      /**
       * The liquidity router (D-liquidity-02..04): add, remove, create-and-seed and swap-and-add, on the factory's pools.
       * NO DEFAULT: zero refuses `protocol.liquidity_router_unset` and no liquidity call is built.
       */
      PROTOCOL_LIQUIDITY_ROUTER_ADDRESS: evmAddressDefaultZero,
      /**
       * The fee tiers a new pool is offered at, in whole bps, comma-separated (D-liquidity-03). An owner list with NO
       * DEFAULT: blank is null, `amm.feeTiers` refuses `amm.fee_tiers_unset`, and the form offers only a custom fee.
       */
      PROTOCOL_AMM_FEE_TIERS_BPS: z.string().default('').transform(parseFeeTiers),
      /**
       * The token the token pages state every price and volume in (D-portfolio-wallet-06, -07). An owner setting with
       * NO DEFAULT: blank or zero is null and `tokens.*` refuses `protocol.tokens_quote_unset`.
       */
      PROTOCOL_TOKENS_QUOTE_TOKEN: z
        .string()
        .default('')
        .refine(
          (raw) => raw.trim() === '' || /^0x[0-9a-fA-F]{40}$/.test(raw.trim()),
          'PROTOCOL_TOKENS_QUOTE_TOKEN must be blank or an address',
        )
        .transform((raw) => (raw.trim() === '' || /^0x0{40}$/.test(raw.trim()) ? null : (raw.trim() as `0x${string}`))),
      /**
       * Worst slippage a swap builder or session check will accept, in bps.
       *
       * NO DEFAULT. Blank / unset / non-integer → null; `buildSwapExactIn` and
       * `checkSessionCall` refuse `protocol.swap_slippage_unset`. 0 means the
       * minimum must equal the fresh quote. Above 5000 is the same refusal —
       * 10_000 bps would make the floor 0. Never invent 50.
       */
      PROTOCOL_SWAP_SLIPPAGE_BPS: z.string().default('').transform(parseSwapSlippageBps),
      /**
       * How long the swap form may use one quote before it must read the pool again, in whole seconds (D-swap-02).
       * NO DEFAULT: blank or not a positive integer is null and `amm.swapSettings` refuses `protocol.swap_settings_unset`.
       */
      PROTOCOL_SWAP_QUOTE_TTL_SECONDS: z.string().default('').transform(parsePositiveWhole),
      /**
       * Blocks on top of a swap's own block before the form calls it filled (D-swap-01). 0 means its own block is enough.
       * NO DEFAULT: blank refuses `protocol.swap_settings_unset`, like the quote lifetime.
       */
      PROTOCOL_SWAP_CONFIRMATIONS: z.string().default('').transform(parseWhole),
      /**
       * The fee cap: the most per unit of gas, in whole wei, that the swap form lets a person offer at any network fee
       * level or as a custom fee (D-swap-11). NO DEFAULT: blank or not a positive whole number is null and
       * `amm.feeLevels` refuses `protocol.swap_fee_cap_unset`, so no level is offered and Swap stays off.
       */
      PROTOCOL_SWAP_MAX_FEE_PER_GAS_WEI: z.string().default('').transform(parseFeeCapWei),
      /**
       * Swap gas paymaster (D-swap-06): the ScopedPaymaster contract on PROTOCOL_CHAIN_ID that sponsors swap gas when
       * deployed and holding a native float. NO DEFAULT: zero means no paymaster is configured and `amm.feeLevels` reports
       * `sponsored: false` ("You pay the network fee").
       */
      PROTOCOL_SWAP_PAYMASTER_ADDRESS: evmAddressDefaultZero,
      /**
       * Paying a swap's network fee in a token (RC-dex-protocol-02): the FeeTokenRelay contract, the relayer URL a signed
       * order is handed to (it sends it and pays the gas; this service holds no key), and the gas a relayed swap is priced
       * for and sent with. NO DEFAULTS: any one blank and `amm.feeTokens`, `amm.feeQuote` and the fee swap refuse
       * `protocol.fee_relay_unset`, and the person pays the fee in native currency.
       */
      PROTOCOL_FEE_RELAY_ADDRESS: evmAddressDefaultZero,
      PROTOCOL_FEE_RELAY_URL: blankIsUnset(z.string().url().optional()),
      PROTOCOL_FEE_RELAY_GAS_LIMIT: z.string().default('').transform(parseRelayGasLimit),
      /**
       * The post-quantum account (J-wallet-27): the PqAccountFactory on PROTOCOL_CHAIN_ID, and the relayer a person's signed
       * turn-on is handed to (it sends it and pays the gas; this service holds no key). NO DEFAULTS: either one blank, or a
       * mainnet chain, and turning it on refuses `protocol.pq_account_unset`. Set them only where the signing page is served
       * on the app's `sign.` host.
       */
      PROTOCOL_PQ_FACTORY_ADDRESS: evmAddressDefaultZero,
      PROTOCOL_PQ_RELAY_URL: blankIsUnset(z.string().url().optional()),
      /**
       * The post-quantum account relayer's cap on sends in one UTC day, the platform's whole; one person may take a tenth of
       * it (src/pq-account/relay-cap.ts). The owner's setting, NO DEFAULT: blank and the account is not set up
       * (`protocol.pq_account_unset`); past the cap a send refuses `protocol.pq_relay_spent` and the relayer is not asked.
       */
      PROTOCOL_PQ_RELAY_SENDS_PER_DAY: blankIsUnset(z.string().max(16).optional()),
      /**
       * Claim links (D-swap-12): the ClaimLinkEscrow contract on PROTOCOL_CHAIN_ID. Its expiry bounds are its own immutable
       * values, read from it. NO DEFAULT: zero refuses `protocol.claim_escrow_unset` and no link can be sent.
       */
      PROTOCOL_CLAIM_ESCROW_ADDRESS: evmAddressDefaultZero,
      /**
       * The sovereign P2P escrow (RC-p2p-01): the SovereignEscrow contract on PROTOCOL_CHAIN_ID that holds a seller's tokens
       * for one P2P order. NO DEFAULT: zero refuses `protocol.escrow_not_deployed` and the contract escrow is not offered.
       * On a mainnet chain every escrow call refuses `audit.external` whatever this says.
       */
      PROTOCOL_P2P_ESCROW_ADDRESS: evmAddressDefaultZero,
      /**
       * The trading venue (D-bridge-chain-04): the SovereignVenue contract on PROTOCOL_CHAIN_ID that a wallet deposits its own
       * tokens into and withdraws them from. NO DEFAULT: zero refuses `protocol.venue_unset` and nothing is built.
       */
      PROTOCOL_VENUE_ADDRESS: evmAddressDefaultZero,
      /**
       * The isolated lending market (D-portfolio-wallet-04): the IsolatedLendingMarket contract on PROTOCOL_CHAIN_ID whose
       * collateral and debt a wallet's positions list reads. NO DEFAULT: zero refuses `protocol.lending_market_unset`.
       */
      PROTOCOL_LENDING_MARKET_ADDRESS: evmAddressDefaultZero,
      /**
       * Router v2 swaps (D-swap-03, D-swap-intents-01, -02): the SovereignRouterV2 contract, the SovereignPermit contract it
       * pulls standing allowances through, and the wrapped native token it wraps around a swap. NO DEFAULTS: any one zero
       * and every v2 swap procedure refuses `protocol.router_v2_unset`; the v1 pool swap is unchanged.
       */
      PROTOCOL_ROUTER_V2_ADDRESS: evmAddressDefaultZero,
      PROTOCOL_SOVEREIGN_PERMIT_ADDRESS: evmAddressDefaultZero,
      PROTOCOL_WRAPPED_NATIVE_ADDRESS: evmAddressDefaultZero,
      /**
       * The longest a permit signature or a standing allowance may last, in seconds (D-swap-intents-01). An owner setting.
       * NO DEFAULT: blank refuses `protocol.permit.lifetime_unset` and no permit is built.
       */
      PROTOCOL_PERMIT_LIFETIME_CAP_SECONDS: z.string().default('').transform(parsePositiveWhole),
      /**
       * Speed up and cancel (RC-dex-protocol-01): how much a replacement raises both fee fields, in basis points (1 to
       * 10000), and the most per gas any replacement may offer, in whole wei. NO DEFAULTS: blank refuses
       * `protocol.fee_bump_unset` / `protocol.fee_ceiling_unset` and nothing is built.
       */
      PROTOCOL_TX_FEE_BUMP_BPS: z
        .string()
        .default('')
        .transform((raw) => {
          const bps = parsePositiveWhole(raw);
          return bps !== null && bps <= 10_000 ? bps : null;
        }),
      PROTOCOL_TX_FEE_CEILING_WEI: z.string().default('').transform(parseFeeCapWei),
      /**
       * The reference tokens a USD price is read against, each counted as one US dollar (D-swap-11): comma-separated
       * addresses on PROTOCOL_CHAIN_ID. NO DEFAULT: blank refuses `protocol.price_settings_unset`.
       */
      PROTOCOL_PRICE_USD_TOKENS: z
        .string()
        .default('')
        .refine((raw) => raw.trim() === '' || parseUsdTokens(raw) !== null, 'PROTOCOL_PRICE_USD_TOKENS must be blank or addresses')
        .transform(parseUsdTokens),
      /**
       * The reliability filter: the least a pool must hold on its priced side, in whole US dollars, for its price to be
       * shown. NO DEFAULT: blank refuses `protocol.price_settings_unset`.
       */
      PROTOCOL_PRICE_MIN_RESERVE_USD: z
        .string()
        .default('')
        .refine(
          (raw) => raw.trim() === '' || parseMinReserveUsd(raw) !== null,
          'PROTOCOL_PRICE_MIN_RESERVE_USD must be blank or whole US dollars above 0',
        )
        .transform(parseMinReserveUsd),
      /**
       * `TokenFactory` for `launch.token-factory` (§8.4). Zero until deployed.
       *
       * A loud zero, for the same reason as the two above: deriving a CREATE2
       * address from `factory = 0x0` yields a real, checksummed, entirely
       * fictional token address — and a creator can publish it and take money at
       * it. Every launch path refuses on this check before any arithmetic runs.
       */
      PROTOCOL_TOKEN_FACTORY_ADDRESS: evmAddressDefaultZero,

      /**
       * Public ERC-4337 bundler. Optional: without it the service still builds
       * operations, and the user submits them. A missing bundler
       * degrades convenience, never access — that is what permissionless means.
       */
      PROTOCOL_BUNDLER_URL: z.string().url().optional(),

      /**
       * svc-indexer and svc-dex, read by `protocol.blockers` through their public procedures. No defaults: a blank URL or
       * timeout means "not connected in this environment", never a guessed localhost or an invented wait.
       */
      INDEXER_URL: blankIsUnset(z.string().url().optional()),
      DEX_URL: blankIsUnset(z.string().url().optional()),
      PROTOCOL_PEER_TIMEOUT_MS: blankIsUnset(z.coerce.number().int().min(100).max(30_000).optional()),

      /**
       * The sanctions representation a wallet signs once before its first signing action (D-developer-compliance-03).
       * The wording is counsel's and the version is the owner's. No default: either blank refuses
       * `compliance.representation_unset` and no signing action starts. A new version asks every wallet again.
       */
      PROTOCOL_REPRESENTATION_VERSION: blankIsUnset(
        z
          .string()
          .max(64)
          .regex(/^[A-Za-z0-9._-]+$/, 'letters, digits, dot, dash or underscore')
          .optional(),
      ),
      PROTOCOL_REPRESENTATION_TEXT: blankIsUnset(z.string().max(4000).optional()),

      /**
       * The wallet session that opens the address book (D-portfolio-wallet-03, src/address-book/session.ts). NO DEFAULT for
       * any of the three: blank refuses `protocol.wallet_session_unset` and no book opens.
       * - the secret seals the sign-in challenge and the session token (an HMAC key, at least 32 characters). It is not a
       *   chain key and signs nothing on any chain; a TEST secret refuses to boot outside dev or test;
       * - the lifetime of a session, in seconds (60 to 86400);
       * - the page origins wallet messages are written for, comma-separated (`https://app.example`).
       */
      PROTOCOL_WALLET_SESSION_SECRET: blankIsUnset(z.string().optional()),
      PROTOCOL_WALLET_SESSION_TTL_SECONDS: blankIsUnset(z.coerce.number().int().min(60).max(86_400).optional()),
      PROTOCOL_WALLET_SESSION_ORIGINS: blankIsUnset(z.string().max(2000).optional()),
      /**
       * The venue wallet connection (J-wallet-09, src/venue-wallet/connection.ts). Owner settings, NO DEFAULT:
       * - how long a connection lasts, in seconds (30 to 2592000); blank refuses `protocol.venue_connection_ttl_unset`;
       * - the wallet sanctions list: comma-separated EVM addresses, or `none` for a list reviewed and left empty. Blank
       *   refuses every connect with `protocol.wallet_sanctions_unset`; a listed wallet refuses `protocol.wallet_sanctioned`.
       * The message is sealed with the wallet session secret and written for its origins, above.
       */
      PROTOCOL_VENUE_CONNECTION_TTL_SECONDS: blankIsUnset(z.string().max(64).optional()),
      PROTOCOL_WALLET_SANCTIONS: blankIsUnset(z.string().max(100_000).optional()),
      /**
       * The embedded self-custody wallet's provider (J-wallet-22, src/embedded-wallet/provider.ts; OWNER 237). The owner's
       * setting, NO DEFAULT: blank refuses `wallet.embedded_provider_unset` and no wallet is made. `turnkey` is the owner's
       * provider, reached through svc-identity at IDENTITY_URL below; `privy` is known but unwired
       * in this build (`wallet.embedded_provider_unwired`). `TEST:test` is the labelled TEST provider, refused at boot
       * outside APP_ENV dev or test; it needs the TEST provider's loopback URL below.
       */
      PROTOCOL_EMBEDDED_WALLET_PROVIDER: blankIsUnset(z.string().max(64).optional()),
      PROTOCOL_EMBEDDED_WALLET_TEST_URL: blankIsUnset(z.string().max(200).optional()),
      /**
       * The calendar month's (UTC) ceiling on signatures prepared for wallets at the owner's paid provider
       * (src/embedded-wallet/paid-signatures.ts). The owner's setting, NO DEFAULT: blank refuses every one
       * (`wallet.paid_signature_ceiling_unset`); a wallet at the TEST provider is never counted.
       */
      PROTOCOL_PAID_SIGNATURES_PER_MONTH: blankIsUnset(z.string().max(16).optional()),
      /**
       * svc-identity's URL, read only when the provider is `turnkey`: svc-identity holds the provider's API key and makes
       * the wallet (`IDENTITY_EMBEDDED_WALLET_PROVISION`), so this service declares no key. Blank then refuses to boot.
       */
      IDENTITY_URL: blankIsUnset(z.string().url().optional()),
      /**
       * Shared secret for outbound service-to-service calls to svc-identity (`embeddedWallet.provision` when the provider
       * is `turnkey`). Not a chain or custody key; optional unless `turnkey` is configured without S2S v3 keypair auth.
       */
      INTERNAL_SERVICE_SECRET: blankIsUnset(z.string().min(32).optional()),
      INTERNAL_SERVICE_BODY_BIND: z.enum(['accept-both', 'require']).default('accept-both'),
      /**
       * Who pays the network fee of a person's own deposit when their wallet holds none of the chain's gas token
       * (J-wallet-24 #2). The owner's setting, NO DEFAULT: sponsoring gas is INTAFACED's spending, so blank is unset and
       * no sponsored deposit is offered (`wallet.gas_sponsor_unset`). This build pays no one's gas, so any value refuses
       * to boot (src/embedded-wallet/gas-sponsor.ts).
       */
      PROTOCOL_GAS_SPONSOR: blankIsUnset(z.string().max(64).optional()),
      /**
       * How many contacts one wallet's address book may hold, and how many wallet groups (D-portfolio-wallet-03). Owner
       * settings, NO DEFAULT: blank refuses `protocol.address_book_max_contacts_unset` / `protocol.wallet_groups_max_unset`.
       */
      PROTOCOL_ADDRESS_BOOK_MAX_CONTACTS: blankIsUnset(z.coerce.number().int().min(1).max(10_000).optional()),
      PROTOCOL_WALLET_GROUPS_MAX: blankIsUnset(z.coerce.number().int().min(1).max(1_000).optional()),

      /**
       * How long a contract ownership challenge stays signable, in seconds (D-launch-listing-01). The owner's setting, no
       * default: blank refuses `protocol.listing.challenge_ttl_unset`. `TEST:<seconds>` only on the local test stack.
       */
      PROTOCOL_LISTING_CHALLENGE_TTL_SECONDS: z.string().default(''),

      /**
       * LOCAL TEST only: `TEST:<absolute path>` of a TEST network registry `networks.list` serves instead of the owner's
       * `deployments/networks.json` (J-dex-protocol-01 #6, #7). Blank serves the owner's file; a TEST value refuses to boot
       * outside APP_ENV dev or test (`networksRegistryPathFromSetting`).
       */
      PROTOCOL_TEST_NETWORKS_REGISTRY: z.string().default(''),

      /**
       * Gas tracker percentiles and history length (D-explorer-01). No default.
       * Blank or malformed refuses `protocol.gasPrice` with `protocol.gas_percentiles_unset`.
       * TEST fixtures may pass `10,50,90` and a block count; this schema does not.
       */
      PROTOCOL_GAS_PERCENTILES: z.string().default(''),
      PROTOCOL_GAS_HISTORY_BLOCKS: z.string().default(''),

      /** Kill-switch mirror for `protocol.smartAccounts` (§14 admin controls). */
      PROTOCOL_RELAY_ENABLED: z
        .union([z.boolean(), z.string()])
        .default(true)
        .transform((v) => (typeof v === 'boolean' ? v : !['0', 'false', 'off', 'no'].includes(v.toLowerCase()))),

      /**
       * 32-byte hex wrap for S-L6 venue API ciphertext. Empty = vault fail-closed
       * (HSM-backed KEK is Nitro / Class X). Not a chain signing key.
       */
      PROTOCOL_VENUE_VAULT_WRAP: z.string().optional(),
    }),
  );

/** The schema the env is parsed with, for tests that read which keys this service declares. */
export { schema };

export const env = loadEnv(schema);
export type Env = typeof env;
