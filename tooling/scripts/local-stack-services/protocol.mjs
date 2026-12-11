// External: The Protocol Plane's read side for the Web3 rooms (/dex, /chain, /protocol, /wallet): the network chip, the chain status,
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

function routerV2Parts() {
  const file = chainRecordPath();
  if (!existsSync(file)) return null;
  const record = JSON.parse(readFileSync(file, 'utf8'));
  return record.routerV2 && record.sovereignPermit && record.wrappedNative ? record : null;
}

function lendingMarket() {
  const file = chainRecordPath();
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, 'utf8')).lendingMarket ?? null;
}

function swapPaymaster() {
  const file = chainRecordPath();
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, 'utf8')).swapPaymaster ?? null;
}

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
      ...(process.env.LOCAL_STACK_PROTOCOL_FEE_TIERS === 'off' ? {} : { PROTOCOL_AMM_FEE_TIERS_BPS: '5,30,100' }),
      ...(chain?.usdToken ? { PROTOCOL_PRICE_USD_TOKENS: chain.usdToken, PROTOCOL_PRICE_MIN_RESERVE_USD: '1000' } : {}),
      PROTOCOL_ENTRYPOINT_ADDRESS: '0x0000000071727De22E5E9d8BAf0edAc6f37da032',
      PROTOCOL_REPRESENTATION_VERSION: /^TEST-\d+$/.test(process.env.LOCAL_STACK_PROTOCOL_REPRESENTATION_VERSION ?? '')
        ? process.env.LOCAL_STACK_PROTOCOL_REPRESENTATION_VERSION
        : 'TEST-1',
      PROTOCOL_REPRESENTATION_TEXT:
        "TEST representation, not counsel's wording: I am not located in, or acting for anyone in, a region where this service is not available.",
      PROTOCOL_SWAP_SLIPPAGE_BPS: '300',
      PROTOCOL_SWAP_QUOTE_TTL_SECONDS: '30',
      PROTOCOL_SWAP_CONFIRMATIONS: '1',
      PROTOCOL_WALLET_SESSION_SECRET: `TEST-${createHash('sha256').update(`protocol wallet session\0${secrets.internal}`).digest('hex')}`,
      PROTOCOL_WALLET_SESSION_TTL_SECONDS: '3600',
      PROTOCOL_WALLET_SESSION_ORIGINS: [CUSTOMER_ORIGIN, CUSTOMER_LOCALHOST_ORIGIN, ...(PUBLIC_ORIGIN ? [PUBLIC_ORIGIN] : [])].join(','),
      PROTOCOL_VENUE_CONNECTION_TTL_SECONDS: venueConnectionTtl(process.env.LOCAL_STACK_VENUE_CONNECTION_TTL_SECONDS),
      ...(process.env.LOCAL_STACK_TEST_REGION_SERVED === 'off' ? { INTAFACED_TEST_BUSINESS_BLOCKS: 'TEST:AA' } : {}),
      ...(process.env.LOCAL_STACK_PROTOCOL_WALLET_SANCTIONS === 'off'
        ? {}
        : { PROTOCOL_WALLET_SANCTIONS: 'TEST:0xe6d1aB28c0f3477FdBdAC2df19743CEae59e8A83' }),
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
      ...(process.env.LOCAL_STACK_PROTOCOL_NETWORKS === 'published'
        ? { PROTOCOL_TEST_NETWORKS_REGISTRY: `TEST:${fileURLToPath(new URL('./protocol-test-networks.json', import.meta.url))}` }
        : {}),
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
      PROTOCOL_GAS_PERCENTILES: '10,50,90',
      PROTOCOL_GAS_HISTORY_BLOCKS: '20',
      PROTOCOL_SWAP_MAX_FEE_PER_GAS_WEI: '100000000000',
      ...(() => {
        const paymaster = chain && process.env.LOCAL_STACK_PROTOCOL_SWAP_PAYMASTER === 'on' ? swapPaymaster() : null;
        return paymaster ? { PROTOCOL_SWAP_PAYMASTER_ADDRESS: paymaster } : {};
      })(),
      ...(chain?.feeRelay
        ? { PROTOCOL_FEE_RELAY_ADDRESS: chain.feeRelay, PROTOCOL_FEE_RELAY_URL: RELAY_URL, PROTOCOL_FEE_RELAY_GAS_LIMIT: '400000' }
        : {}),
      ...(chain ? { PROTOCOL_TOKENS_QUOTE_TOKEN: '0x00000000000000000000000000000000000b0b00' } : {}),
      PROTOCOL_LISTING_CHALLENGE_TTL_SECONDS: 'TEST:300',
      ...(chain?.claimEscrow ? { PROTOCOL_CLAIM_ESCROW_ADDRESS: chain.claimEscrow } : {}),
      ...(chain?.venue ? { PROTOCOL_VENUE_ADDRESS: chain.venue } : {}),
      ...(chain?.p2pEscrow ? { PROTOCOL_P2P_ESCROW_ADDRESS: chain.p2pEscrow } : {}),
      ...(chain?.pqFactory && !PUBLIC_ORIGIN
        ? { PROTOCOL_PQ_FACTORY_ADDRESS: chain.pqFactory, PROTOCOL_PQ_RELAY_URL: PQ_RELAY_URL, PROTOCOL_PQ_RELAY_SENDS_PER_DAY: '1000' }
        : {}),
      ...(() => {
        const market = chain ? lendingMarket() : null;
        return market ? { PROTOCOL_LENDING_MARKET_ADDRESS: market } : {};
      })(),
      ...(chain?.accountFactory && chain?.accountImplementation
        ? { PROTOCOL_FACTORY_ADDRESS: chain.accountFactory, PROTOCOL_IMPLEMENTATION_ADDRESS: chain.accountImplementation }
        : {}),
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
