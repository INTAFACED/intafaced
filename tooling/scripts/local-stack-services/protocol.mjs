// The Protocol Plane's read side for the Web3 rooms (/dex, /chain, /protocol, /wallet): the network chip, the chain status,
// the network card and the action blockers read svc-protocol (J-dex-protocol-01). It holds no key and posts nothing.
// PROTOCOL_CHAIN_ID is the app's network id, 84532 (the wallet guard's APP_CHAIN_ID), so the labels read as they will
// once the owner publishes a node.
// PROTOCOL_RPC_URL: when anvil is installed the stack runs a LOCAL TEST chain (tooling/scripts/local-test-chain.mjs):
// a throwaway anvil on loopback with chain id 84532, seeded with TEST tokens, TEST pools and a router, and svc-protocol
// reads it through the chain's gate. It is a stand-in, not Base Sepolia: it forks nothing and reaches nothing. A journey
// that asserts the node is unreachable closes the gate (J-dex-protocol-01). With no anvil the stack runs no node and the
// URL is UNUSED, so every chain read refuses as unreachable (rail.crypto).
// PROTOCOL_AMM_FACTORY_ADDRESS is the seeded TEST pool factory on that chain; with no chain it stays the zero default.
// PROTOCOL_ENTRYPOINT_ADDRESS is the ERC-4337 v0.7 EntryPoint, the address the Base Sepolia deploy requires
// (src/deployments/sepolia-deploy-env.ts). PROTOCOL_FACTORY_ADDRESS and PROTOCOL_IMPLEMENTATION_ADDRESS are the TEST
// chain's seeded smart account factory and implementation (J-dex-protocol-08's session keys); with no chain they stay the
// zero default (not deployed) and their paths refuse by name. INDEXER_URL and DEX_URL stay unset (not started here): the blockers say "not connected". DATABASE_URL
// is this stack's svc_protocol role; protocol is in SCHEMAS, so db:migrate runs before the process listens.
// PROTOCOL_FEE_RELAY_*: the TEST network-fee relay (RC-dex-protocol-02) the seed deployed, the TEST relayer stand-in
// local-test-chain.mjs serves, and the gas a relayed swap is priced for. With no chain all three stay blank and paying
// the fee in a token refuses protocol.fee_relay_unset.
// PROTOCOL_LIQUIDITY_ROUTER_ADDRESS is the seeded TEST liquidity router (D-liquidity-02..04, J-dex-protocol-12); with
// no chain it stays blank and adding or removing liquidity refuses protocol.liquidity_router_unset.
// PROTOCOL_AMM_FEE_TIERS_BPS is the TEST list of fee tiers the new-pool form offers (labelled in the same profile).
// Two journey switches, on a start or restart (J-dex-protocol-12 #3): `LOCAL_STACK_PROTOCOL_FEE_TIERS=off` leaves the
// tier list blank, so the form shows only the custom entry, and `LOCAL_STACK_PROTOCOL_AMM_FACTORY=off` leaves the
// factory at its zero default, so creating a pool refuses with the crypto network notice (rail.crypto).
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  BRIDGE_ATTESTER_URL,
  BRIDGE_TOKEN,
  chainRecordPath,
  PQ_RELAY_URL,
  RELAY_URL,
  SECOND_CHAIN_ID,
  SECOND_GATE_URL,
  TEST_CHAIN_ID,
} from '../local-test-chain.mjs';

/**
 * Router v2's TEST parts from the chain's own record (J-dex-protocol-03): the router, SovereignPermit and TEST Wrapped
 * ETH the seed deployed. Read here so the stack's shared chain summary stays as it is; null with no record.
 */
function routerV2Parts() {
  const file = chainRecordPath();
  if (!existsSync(file)) return null;
  const record = JSON.parse(readFileSync(file, 'utf8'));
  return record.routerV2 && record.sovereignPermit && record.wrappedNative ? record : null;
}

/** The TEST lending market from the chain's own record (J-dex-protocol-06 #4), read as routerV2Parts is; null with none. */
function lendingMarket() {
  const file = chainRecordPath();
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, 'utf8')).lendingMarket ?? null;
}

/** The TEST swap gas paymaster from the chain's own record (J-dex-protocol-02 #7), read only when switched on. */
function swapPaymaster() {
  const file = chainRecordPath();
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, 'utf8')).swapPaymaster ?? null;
}

/** The stack's TEST venue connection lifetime: one minute (the journeys'), or the whole seconds a start names. */
export function venueConnectionTtl(raw) {
  const value = raw?.trim() ?? '';
  if (!value) return 'TEST:60';
  if (!/^\d+$/.test(value)) throw new Error(`LOCAL_STACK_VENUE_CONNECTION_TTL_SECONDS must be whole seconds, got "${raw}"`);
  return `TEST:${value}`;
}

export default ({ c, secrets, dbUrl, urlOf, PORTS, UNUSED, testChain, CUSTOMER_ORIGIN, CUSTOMER_LOCALHOST_ORIGIN, PUBLIC_ORIGIN }) => ({
  name: 'protocol',
  env: () => {
    const chain = testChain?.() ?? null;
    return {
      ...c('svc-protocol', PORTS.protocol),
      DATABASE_URL: dbUrl('svc_protocol', secrets),
      PROTOCOL_CHAIN_ID: '84532',
      PROTOCOL_RPC_URL: chain ? chain.rpcUrl : UNUSED,
      ...(chain && process.env.LOCAL_STACK_PROTOCOL_AMM_FACTORY !== 'off' ? { PROTOCOL_AMM_FACTORY_ADDRESS: chain.factory } : {}),
      ...(chain?.liquidityRouter ? { PROTOCOL_LIQUIDITY_ROUTER_ADDRESS: chain.liquidityRouter } : {}),
      // LOCAL TEST only (tooling/profiles/test-owner-values/protocol.json): the fee tiers offered when a pool is created,
      // in bps. Production stays blank: the form then offers only a custom fee, and the tier list refuses
      // amm.fee_tiers_unset.
      ...(process.env.LOCAL_STACK_PROTOCOL_FEE_TIERS === 'off' ? {} : { PROTOCOL_AMM_FEE_TIERS_BPS: '5,30,100' }),
      // LOCAL TEST price reference: the seeded TEST USD token counts as one dollar, and a pool must hold 1,000 TEST USD
      // worth on its priced side (labelled in tooling/profiles/test-owner-values/protocol.json). Blank in production.
      ...(chain?.usdToken ? { PROTOCOL_PRICE_USD_TOKENS: chain.usdToken, PROTOCOL_PRICE_MIN_RESERVE_USD: '1000' } : {}),
      PROTOCOL_ENTRYPOINT_ADDRESS: '0x0000000071727De22E5E9d8BAf0edAc6f37da032',
      // LOCAL TEST only, the labelled values in tooling/profiles/test-owner-values/protocol.json: the representation a
      // wallet signs once before its first signing action. Production stays blank and every signing action refuses
      // (compliance.representation_unset) until counsel's text and the owner's version are set.
      // `LOCAL_STACK_PROTOCOL_REPRESENTATION_VERSION=<TEST-n>` on a restart serves a newer TEST version, so a wallet that
      // accepted TEST-1 is asked again (J-dex-protocol-01 #8). Only a TEST version is taken.
      PROTOCOL_REPRESENTATION_VERSION: /^TEST-\d+$/.test(process.env.LOCAL_STACK_PROTOCOL_REPRESENTATION_VERSION ?? '')
        ? process.env.LOCAL_STACK_PROTOCOL_REPRESENTATION_VERSION
        : 'TEST-1',
      PROTOCOL_REPRESENTATION_TEXT:
        "TEST representation, not counsel's wording: I am not located in, or acting for anyone in, a region where this service is not available.",
      // LOCAL TEST swap settings, labelled in the same file: the slippage ceiling, the quote lifetime and the confirmations
      // before a swap reads filled. Production stays blank and the swap form refuses by name.
      PROTOCOL_SWAP_SLIPPAGE_BPS: '300',
      PROTOCOL_SWAP_QUOTE_TTL_SECONDS: '30',
      PROTOCOL_SWAP_CONFIRMATIONS: '1',
      // LOCAL TEST only (tooling/profiles/test-owner-values/protocol.json): the wallet session that opens the address book
      // (J-dex-protocol-04). The secret is TEST-labelled and derived from this machine's secrets.json, so it is never a
      // literal in the tree; svc-protocol refuses to boot on a TEST secret outside dev or test. Production stays blank and
      // the address book refuses protocol.wallet_session_unset until the owner sets all three.
      PROTOCOL_WALLET_SESSION_SECRET: `TEST-${createHash('sha256').update(`protocol wallet session\0${secrets.internal}`).digest('hex')}`,
      PROTOCOL_WALLET_SESSION_TTL_SECONDS: '3600',
      PROTOCOL_WALLET_SESSION_ORIGINS: [CUSTOMER_ORIGIN, CUSTOMER_LOCALHOST_ORIGIN, ...(PUBLIC_ORIGIN ? [PUBLIC_ORIGIN] : [])].join(','),
      // LOCAL TEST only (same profile): the venue wallet connection (J-wallet-09). A one-minute lifetime, so the journey's
      // expiry step waits a minute, and a wallet sanctions list of one TEST address the journey derives from a TEST seed.
      // Production stays blank and connecting refuses protocol.venue_connection_ttl_unset / protocol.wallet_sanctions_unset.
      // `LOCAL_STACK_PROTOCOL_WALLET_SANCTIONS=off` on a start or restart leaves the list blank instead, so the blank-list
      // refusal can be seen too (J-wallet-09 #1). `LOCAL_STACK_VENUE_CONNECTION_TTL_SECONDS=<whole seconds>` on a start or
      // restart sets another TEST lifetime: the beta's testers would otherwise see a connection expire the minute they
      // sign it (#14305).
      PROTOCOL_VENUE_CONNECTION_TTL_SECONDS: venueConnectionTtl(process.env.LOCAL_STACK_VENUE_CONNECTION_TTL_SECONDS),
      // LOCAL TEST only: `LOCAL_STACK_TEST_REGION_SERVED=off` on a restart adds a TEST business block for the TEST region
      // AA (a user-assigned ISO code, no country; packages/config jurisdiction.ts testBusinessBlocksFromEnv), and edge.mjs
      // then stamps every request from AA, so the venue wallet's jurisdiction guard refuses denied.region_blocked with its
      // reason (J-wallet-09 #1, OWNER 237). The sanctions list is never touched.
      ...(process.env.LOCAL_STACK_TEST_REGION_SERVED === 'off' ? { INTAFACED_TEST_BUSINESS_BLOCKS: 'TEST:AA' } : {}),
      ...(process.env.LOCAL_STACK_PROTOCOL_WALLET_SANCTIONS === 'off'
        ? {}
        : { PROTOCOL_WALLET_SANCTIONS: 'TEST:0xe6d1aB28c0f3477FdBdAC2df19743CEae59e8A83' }),
      // LOCAL TEST only (same profile): the embedded self-custody wallet's provider (J-wallet-22) is the labelled TEST
      // provider this stack runs (local-test-wallet-provider.mjs), on loopback. Production stays blank and Create with a passkey
      // refuses wallet.embedded_provider_unset. `LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET=off` on a restart leaves it blank, so
      // that refusal can be seen too (J-wallet-22 #1); `=no-export` sets TEST:test-no-export, the same TEST provider
      // standing in for one whose plan offers no key export (J-wallet-22 #5); `=turnkey` names the owner's provider, reached
      // through svc-identity, which then holds his keys from the box's sealed file (identity.mjs). Under it the TEST
      // provider keeps serving: the wallets made there keep signing there, and svc-identity routes the automated walkers'
      // new wallets there (LOCAL_STACK_EMBEDDED_WALLET_WALKERS, identity.mjs), so only invited testers' wallets are at the
      // paid provider. `LOCAL_STACK_PAID_SIGNATURES_PER_MONTH` is the month's ceiling on signatures there (#11567); blank
      // refuses every one.
      ...(process.env.LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET === 'off'
        ? {}
        : process.env.LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET === 'turnkey'
          ? {
              PROTOCOL_EMBEDDED_WALLET_PROVIDER: 'turnkey',
              IDENTITY_URL: urlOf('identity'),
              PROTOCOL_EMBEDDED_WALLET_TEST_URL: `http://127.0.0.1:${PORTS['test-wallet-provider']}`,
              ...(process.env.LOCAL_STACK_PAID_SIGNATURES_PER_MONTH
                ? { PROTOCOL_PAID_SIGNATURES_PER_MONTH: process.env.LOCAL_STACK_PAID_SIGNATURES_PER_MONTH }
                : {}),
            }
          : {
              PROTOCOL_EMBEDDED_WALLET_PROVIDER:
                process.env.LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET === 'no-export' ? 'TEST:test-no-export' : 'TEST:test',
              PROTOCOL_EMBEDDED_WALLET_TEST_URL: `http://127.0.0.1:${PORTS['test-wallet-provider']}`,
            }),
      // LOCAL TEST only: `LOCAL_STACK_PROTOCOL_NETWORKS=published` on a restart serves the TEST network registry beside this
      // file (protocol-test-networks.json: a TEST RPC address, currency and faucet on .invalid hosts) instead of the owner's
      // deployments/networks.json, so a journey sees what Add to wallet offers once a network is published
      // (J-dex-protocol-01 #6, #7). svc-protocol refuses to boot with it outside APP_ENV dev or test.
      ...(process.env.LOCAL_STACK_PROTOCOL_NETWORKS === 'published'
        ? { PROTOCOL_TEST_NETWORKS_REGISTRY: `TEST:${fileURLToPath(new URL('./protocol-test-networks.json', import.meta.url))}` }
        : {}),
      // LOCAL TEST only, labelled in the same profile: `LOCAL_STACK_PROTOCOL_BRIDGE=on` on a restart (J-dex-protocol-05 #6)
      // serves the TEST bridge route table and its TEST provider: the TEST bridge token on both TEST chains, read through
      // their gates, and the TEST attester local-test-chain.mjs serves. Off (the default) the route table is the owner's
      // blank one, as #5 reads it, and every transfer refuses bridge.provider_unset.
      ...(chain && process.env.LOCAL_STACK_PROTOCOL_BRIDGE === 'on'
        ? {
            PROTOCOL_BRIDGE_ROUTES: 'TEST',
            PROTOCOL_BRIDGE_TOKEN_ADDRESS: BRIDGE_TOKEN,
            PROTOCOL_BRIDGE_RPC_URLS: JSON.stringify({ [TEST_CHAIN_ID]: chain.rpcUrl, [SECOND_CHAIN_ID]: SECOND_GATE_URL }),
            PROTOCOL_BRIDGE_ATTESTER_URL: BRIDGE_ATTESTER_URL,
          }
        : {}),
      PROTOCOL_ADDRESS_BOOK_MAX_CONTACTS: '50',
      PROTOCOL_WALLET_GROUPS_MAX: '10',
      // LOCAL TEST network fee settings, labelled in the same file: the percentiles of the last blocks' priority fees for
      // Slow, Normal and Fast, how many blocks they are read from, and the fee cap per gas (100 gwei). Production stays
      // blank and the fee levels refuse by name (protocol.gas_percentiles_unset, protocol.swap_fee_cap_unset).
      PROTOCOL_GAS_PERCENTILES: '10,50,90',
      PROTOCOL_GAS_HISTORY_BLOCKS: '20',
      PROTOCOL_SWAP_MAX_FEE_PER_GAS_WEI: '100000000000',
      // LOCAL TEST only (J-dex-protocol-02 #7): `LOCAL_STACK_PROTOCOL_SWAP_PAYMASTER=on` points svc-protocol at the
      // seeded funded ScopedPaymaster on the TEST chain so `amm.feeLevels` reports `sponsored: true`. Off (the default)
      // and in production it stays blank, so `sponsored` is false ("You pay the network fee").
      ...(() => {
        const paymaster = chain && process.env.LOCAL_STACK_PROTOCOL_SWAP_PAYMASTER === 'on' ? swapPaymaster() : null;
        return paymaster ? { PROTOCOL_SWAP_PAYMASTER_ADDRESS: paymaster } : {};
      })(),
      // LOCAL TEST only, labelled in the same file: the seeded fee relay, its TEST relayer and the gas a relayed swap is
      // priced for. Production stays blank and paying the fee in a token refuses protocol.fee_relay_unset.
      ...(chain?.feeRelay
        ? { PROTOCOL_FEE_RELAY_ADDRESS: chain.feeRelay, PROTOCOL_FEE_RELAY_URL: RELAY_URL, PROTOCOL_FEE_RELAY_GAS_LIMIT: '400000' }
        : {}),
      // LOCAL TEST only, labelled in the same file: the token pages state prices in TEST Token B. Production stays
      // blank and the token pages refuse protocol.tokens_quote_unset. With no chain there is nothing to price.
      ...(chain ? { PROTOCOL_TOKENS_QUOTE_TOKEN: '0x00000000000000000000000000000000000b0b00' } : {}),
      // LOCAL TEST only (same profile): how long a contract ownership challenge stays signable. Blank in production refuses
      // protocol.listing.challenge_ttl_unset and no challenge is issued.
      PROTOCOL_LISTING_CHALLENGE_TTL_SECONDS: 'TEST:300',
      // LOCAL TEST only, labelled in the same file: the seeded claim-link escrow (D-swap-12), whose expiry bounds are its
      // own immutable values, and the fee bump and per-gas ceiling a speed-up or cancel is built with (RC-dex-protocol-01).
      // Production stays blank and they refuse protocol.claim_escrow_unset, protocol.fee_bump_unset and
      // protocol.fee_ceiling_unset.
      ...(chain?.claimEscrow ? { PROTOCOL_CLAIM_ESCROW_ADDRESS: chain.claimEscrow } : {}),
      // LOCAL TEST only: the TEST chain's trading venue (seed-test-chain.ts ensureVenueParts), so a wallet's venue deposit
      // and withdraw build against a real SovereignVenue. Production stays blank and refuses protocol.venue_unset.
      ...(chain?.venue ? { PROTOCOL_VENUE_ADDRESS: chain.venue } : {}),
      // LOCAL TEST only: the TEST chain's P2P escrow (seed-test-chain.ts ensureP2pEscrow), so a contract-escrow P2P order
      // (J-p2p-21) opens a real SovereignEscrow deal. Production stays blank and refuses protocol.escrow_not_deployed.
      ...(chain?.p2pEscrow ? { PROTOCOL_P2P_ESCROW_ADDRESS: chain.p2pEscrow } : {}),
      // LOCAL TEST only, labelled in the same file: the post-quantum account (J-wallet-27), its factory on the TEST chain and
      // the TEST relayer and its TEST daily cap on sends. Blank in production and on a stack opened on a public name, whose
      // `sign.` host serves no page yet.
      ...(chain?.pqFactory && !PUBLIC_ORIGIN
        ? { PROTOCOL_PQ_FACTORY_ADDRESS: chain.pqFactory, PROTOCOL_PQ_RELAY_URL: PQ_RELAY_URL, PROTOCOL_PQ_RELAY_SENDS_PER_DAY: '1000' }
        : {}),
      // LOCAL TEST only: the TEST chain's lending market (seed-test-chain.ts ensureLendingParts), so a wallet's lending
      // position is read from a real IsolatedLendingMarket. Production stays blank and refuses protocol.lending_market_unset.
      ...(() => {
        const market = chain ? lendingMarket() : null;
        return market ? { PROTOCOL_LENDING_MARKET_ADDRESS: market } : {};
      })(),
      // LOCAL TEST only: the TEST chain's smart account factory and implementation (seed-test-chain.ts ensureAccountParts),
      // so a wallet's smart account and its session keys are real on the TEST chain. With no chain both stay zero.
      ...(chain?.accountFactory && chain?.accountImplementation
        ? { PROTOCOL_FACTORY_ADDRESS: chain.accountFactory, PROTOCOL_IMPLEMENTATION_ADDRESS: chain.accountImplementation }
        : {}),
      // LOCAL TEST only, labelled in the same file: router v2, SovereignPermit and TEST Wrapped ETH as the seed deployed
      // them (D-swap-03, D-swap-intents-01, -02), and the TEST cap on how long a permit or standing allowance may last.
      // Production stays blank and the v2 swap refuses protocol.router_v2_unset and protocol.permit.lifetime_unset.
      ...(() => {
        const v2 = chain ? routerV2Parts() : null;
        return v2
          ? {
              PROTOCOL_ROUTER_V2_ADDRESS: v2.routerV2,
              PROTOCOL_SOVEREIGN_PERMIT_ADDRESS: v2.sovereignPermit,
              PROTOCOL_WRAPPED_NATIVE_ADDRESS: v2.wrappedNative,
            }
          : {};
      })(),
      PROTOCOL_PERMIT_LIFETIME_CAP_SECONDS: '2592000',
      PROTOCOL_TX_FEE_BUMP_BPS: '2000',
      PROTOCOL_TX_FEE_CEILING_WEI: '100000000000',
    };
  },
});
