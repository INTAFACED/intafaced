// External: PROTOCOL_ENTRYPOINT_ADDRESS is the ERC-4337 v0.7 EntryPoint.
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PQ_RELAY_URL } from '../local-test-chain.mjs';
import { edgeRooms, walletNodesWith } from '../../beta/beta-rooms-list.mjs';
import { TEST_CHAIN_ID } from '../local-test-facts.mjs';
import { HL_TESTNET_WALLET_NODE, TEST_VENUE_DEPOSIT_ADDRESS, userVenueKind, walletProviderNodes } from '../local-test-venue.mjs';
import { NO_PASSKEY, REMEMBERED, shortWayIn } from '../short-way-in.mjs';

export function venueConnectionTtl(raw) {
  const value = raw?.trim() ?? '';
  if (!value) return 'TEST:60';
  if (!/^\d+$/.test(value)) throw new Error(`LOCAL_STACK_VENUE_CONNECTION_TTL_SECONDS must be whole seconds, got "${raw}"`);
  return `TEST:${value}`;
}

/** No lawyer has seen it (project-state#5620). What says so is the version, `TEST-…` or `draft-…`: svc-protocol starts with one of those on a test stack alone. */
const NOT_THERE = 'I am not located in, or acting for anyone in, a region where this service is not available.';

/** `HL_TESTNET_DEPOSIT_ROUTE` of `@intafaced/venue-hyperliquid`. A test compares the two. */
export const HL_TESTNET_TAKES_IN = Object.freeze({
  chainId: HL_TESTNET_WALLET_NODE.chainId,
  token: '0x1baabb04529d43a73232b713c0fe471f7c7334d5',
  to: '0x08cfc1b6b2dcf36a1480b99353a354aa8ac56f89',
});

/** Where svc-money runs, a wallet we made asks it before it signs a payment. What goes to trading, into their Spending or into their savings is no payment. */
export function counted({ moneyRooms }, chain, { MONEY_URL } = edgeRooms()) {
  if (!MONEY_URL || !moneyRooms || !chain?.usdToken) return {};
  const here = { chainId: TEST_CHAIN_ID, token: chain.usdToken };
  const dollars = {
    ...here,
    trading: [{ ...here, to: TEST_VENUE_DEPOSIT_ADDRESS }, HL_TESTNET_TAKES_IN],
    spending: 'TEST',
    savings: 'TEST',
  };
  return { PROTOCOL_MONEY_URL: MONEY_URL, PROTOCOL_MONEY_SECRET: moneyRooms, PROTOCOL_DOLLARS: JSON.stringify(dollars) };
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
      ...(chain?.usdToken ? { PROTOCOL_PRICE_USD_TOKENS: chain.usdToken, PROTOCOL_PRICE_MIN_RESERVE_USD: '1000' } : {}),
      PROTOCOL_ENTRYPOINT_ADDRESS: '0x0000000071727De22E5E9d8BAf0edAc6f37da032',
      PROTOCOL_REPRESENTATION_VERSION: /^TEST-\d+$/.test(process.env.LOCAL_STACK_PROTOCOL_REPRESENTATION_VERSION ?? '')
        ? process.env.LOCAL_STACK_PROTOCOL_REPRESENTATION_VERSION
        : PUBLIC_ORIGIN
          ? // whoever signed other words before is asked once more
            'draft-2'
          : 'TEST-1',
      PROTOCOL_REPRESENTATION_TEXT: PUBLIC_ORIGIN ? NOT_THERE : `TEST representation, not counsel's wording: ${NOT_THERE}`,
      PROTOCOL_WALLET_OWNER_READ_SECRET: secrets.moneyRooms,
      PROTOCOL_WALLET_STANDS_READ_SECRET: secrets.moneyRooms,
      ...counted(secrets, chain),
      PROTOCOL_WALLET_SESSION_SECRET: `TEST-${createHash('sha256').update(`protocol wallet session\0${secrets.internal}`).digest('hex')}`,
      PROTOCOL_WALLET_SESSION_TTL_SECONDS: '3600',
      PROTOCOL_WALLET_SESSION_ORIGINS: [CUSTOMER_ORIGIN, CUSTOMER_LOCALHOST_ORIGIN, ...(PUBLIC_ORIGIN ? [PUBLIC_ORIGIN] : [])].join(','),
      ...(shortWayIn(PUBLIC_ORIGIN) ? REMEMBERED : {}),
      ...(shortWayIn(PUBLIC_ORIGIN) && process.env.LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET !== 'off' ? NO_PASSKEY : {}),
      PROTOCOL_VENUE_CONNECTION_TTL_SECONDS: venueConnectionTtl(process.env.LOCAL_STACK_VENUE_CONNECTION_TTL_SECONDS),
      // Play money stands on the stack's own TEST chain, the one a wallet can be read on.
      ...(['hl-testnet', 'hl-recorded'].includes(userVenueKind(process.env.LOCAL_STACK_USER_VENUE))
        ? { PROTOCOL_VENUE_CHAIN_ID: String(HL_TESTNET_WALLET_NODE.chainId) }
        : {}),
      // The practice exchange lends on coins (`testVenueEnv` tells it the same), so a loan can be paid back while the account is frozen.
      ...(process.env.PRACTICE_VENUE_LENDS === 'on' ? { PRACTICE_VENUE_LENDS: 'on' } : {}),
      ...(process.env.LOCAL_STACK_TEST_REGION_SERVED === 'off' ? { INTAFACED_TEST_BUSINESS_BLOCKS: 'TEST:AA' } : {}),
      ...(process.env.LOCAL_STACK_PROTOCOL_WALLET_SANCTIONS === 'off'
        ? {}
        : { PROTOCOL_WALLET_SANCTIONS: 'TEST:0xe6d1aB28c0f3477FdBdAC2df19743CEae59e8A83' }),
      // Whether somebody's account is paused, asked right before a wallet of ours signs and before anything goes to protected money.
      IDENTITY_URL: urlOf('identity'),
      // Whether payments are stopped for everybody, asked before a protected account pays somebody.
      LEDGER_URL: urlOf('ledger'),
      // Whether a permission is the one that closes trades in a freeze. Trade says no to each until its own switch is on.
      TRADE_URL: urlOf('trade'),
      ...(process.env.LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET === 'off'
        ? {}
        : process.env.LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET === 'turnkey'
          ? {
              PROTOCOL_EMBEDDED_WALLET_PROVIDER: 'turnkey',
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
      ...(process.env.LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET === 'off'
        ? {}
        : (() => {
            // Every wallet, the testers' too, is read and sends through this service. So it knows every network the TEST provider's wallet knows: the
            // stack's own TEST chain, where play money and protected money lie, the venue's, and that of a room that plays one of its own.
            const live = walletProviderNodes(userVenueKind(process.env.LOCAL_STACK_USER_VENUE) ?? '', process.env);
            const known = { ...(chain?.rpcUrl ? { [TEST_CHAIN_ID]: chain.rpcUrl } : {}), ...(live ? JSON.parse(live) : {}) };
            const nodes = walletNodesWith(Object.keys(known).length ? JSON.stringify(known) : '');
            return nodes ? { PROTOCOL_WALLET_NODE_URLS: nodes } : {};
          })()),
      ...(process.env.LOCAL_STACK_PROTOCOL_NETWORKS === 'published'
        ? { PROTOCOL_TEST_NETWORKS_REGISTRY: `TEST:${fileURLToPath(new URL('./protocol-test-networks.json', import.meta.url))}` }
        : {}),
      PROTOCOL_ADDRESS_BOOK_MAX_CONTACTS: '50',
      PROTOCOL_WALLET_GROUPS_MAX: '10',
      ...(chain?.p2pEscrow ? { PROTOCOL_P2P_ESCROW_ADDRESS: chain.p2pEscrow } : {}),
      ...(chain?.p2pEscrowJudge ? { PROTOCOL_P2P_ESCROW_JUDGE_ADDRESS: chain.p2pEscrowJudge } : {}),
      ...(chain?.pqFactory && !PUBLIC_ORIGIN
        ? { PROTOCOL_PQ_FACTORY_ADDRESS: chain.pqFactory, PROTOCOL_PQ_RELAY_URL: PQ_RELAY_URL, PROTOCOL_PQ_RELAY_SENDS_PER_DAY: '1000' }
        : {}),
      // The protected account: on a test stack, and under a public name such as the beta's only once somebody switches it on.
      ...(chain?.accountKeeper && (!PUBLIC_ORIGIN || process.env.LOCAL_STACK_PROTECTED_ACCOUNT === 'on')
        ? {
            PROTOCOL_ACCOUNT_KEEPERS: JSON.stringify({ [TEST_CHAIN_ID]: chain.accountKeeper }),
            PROTOCOL_ACCOUNT_KEEPER_PRACTICE: 'on',
          }
        : {}),
      ...(chain?.accountFactory && chain?.accountImplementation
        ? { PROTOCOL_FACTORY_ADDRESS: chain.accountFactory, PROTOCOL_IMPLEMENTATION_ADDRESS: chain.accountImplementation }
        : {}),
    };
  },
});
