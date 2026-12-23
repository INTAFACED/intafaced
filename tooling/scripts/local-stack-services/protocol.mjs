// External: PROTOCOL_ENTRYPOINT_ADDRESS is the ERC-4337 v0.7 EntryPoint.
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
import { HL_TESTNET_WALLET_NODE, userVenueKind, walletProviderNodes } from '../local-test-venue.mjs';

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
        : PUBLIC_ORIGIN
          ? 'draft-1'
          : 'TEST-1',
      PROTOCOL_REPRESENTATION_TEXT: `${PUBLIC_ORIGIN ? 'Draft' : 'TEST'} representation, not counsel's wording: I am not located in, or acting for anyone in, a region where this service is not available.`,
      PROTOCOL_SWAP_SLIPPAGE_BPS: '300',
      PROTOCOL_SWAP_QUOTE_TTL_SECONDS: '30',
      PROTOCOL_SWAP_CONFIRMATIONS: '1',
      PROTOCOL_WALLET_SESSION_SECRET: `TEST-${createHash('sha256').update(`protocol wallet session\0${secrets.internal}`).digest('hex')}`,
      PROTOCOL_WALLET_SESSION_TTL_SECONDS: '3600',
      PROTOCOL_WALLET_SESSION_ORIGINS: [CUSTOMER_ORIGIN, CUSTOMER_LOCALHOST_ORIGIN, ...(PUBLIC_ORIGIN ? [PUBLIC_ORIGIN] : [])].join(','),
      PROTOCOL_VENUE_CONNECTION_TTL_SECONDS: venueConnectionTtl(process.env.LOCAL_STACK_VENUE_CONNECTION_TTL_SECONDS),
      ...(['hl-testnet', 'hl-recorded', 'practice'].includes(userVenueKind(process.env.LOCAL_STACK_USER_VENUE))
        ? { PROTOCOL_VENUE_CHAIN_ID: String(HL_TESTNET_WALLET_NODE.chainId) }
        : {}),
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
              ...(() => {
                const nodes = walletProviderNodes(userVenueKind(process.env.LOCAL_STACK_USER_VENUE) ?? '', process.env);
                return nodes ? { PROTOCOL_WALLET_NODE_URLS: nodes } : {};
              })(),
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
      ...(chain?.p2pEscrowJudge ? { PROTOCOL_P2P_ESCROW_JUDGE_ADDRESS: chain.p2pEscrowJudge } : {}),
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
