import { privateKeyToAccount } from 'viem/accounts';
import { demoWalletKey } from './seed.mjs';

const DAY = 86_400_000;
const HOUR = 3_600_000;
export const DEMO_WALLET = privateKeyToAccount(demoWalletKey()).address;
export const DEMO_USDC = `0x${'5dc'.padStart(40, '0')}`;
export const DEMO_WALLET_USDC = 4_210_000_000n;
const OTHER_WALLET = '0x41d0c0de00000000000000000000000000007e2c';
const CHAIN_ID = 421614;
const VENUE_ID = 'hyperliquid-testnet';
const GUID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const walletPath = (path) => path === '/wallet';

const ok = (data) => ({ status: 200, json: { result: { data } } });

const trpc = {
  '/api/protocol/trpc/embeddedWallet.status': (at) => ({
    provider: { id: 'test', displayName: 'Demo passkey provider', test: true, capabilities: { export: true, recovery: true } },
    wallet: {
      address: DEMO_WALLET,
      providerWalletId: 'testw_demo',
      provider: 'test',
      idempotencyKey: 'wallet:embedded:demo',
      createdAt: at(-30 * DAY),
      test: true,
      holdsKey: false,
    },
    gasSponsor: { set: false, code: 'wallet.gas_sponsor_unset' },
  }),
  '/api/protocol/trpc/venueWallet.status': (at) => ({
    connections: [
      [DEMO_WALLET, 6],
      [OTHER_WALLET, 1],
    ].map(([address, days]) => ({
      address,
      chainId: CHAIN_ID,
      connectedAt: at(-DAY),
      expiresAt: at(days * DAY),
      status: 'live',
      holdsKey: false,
    })),
    made: { address: DEMO_WALLET, status: 'live' },
  }),
  '/api/protocol/trpc/pqAccount.status': () => ({
    available: true,
    account: { address: OTHER_WALLET, mainKey: `0x${'a'.repeat(64)}`, backupKey: `0x${'b'.repeat(64)}` },
  }),
  '/api/protocol/trpc/chainStatus': () => ({
    reachable: true,
    configuredChainId: 84532,
    observedChainId: 84532,
    blockNumber: '98765432',
    suiteConfigured: true,
    suiteDeployed: true,
    tokenFactoryConfigured: true,
    tokenFactoryDeployed: true,
    refusalCode: null,
    reason: null,
    expectedChainId: 84532,
    actualChainId: 84532,
    usable: true,
    launchUsable: true,
  }),
  '/api/protocol/trpc/amm.pairs': () => ({ factory: OTHER_WALLET, blockNumber: '98765432', tokens: [], pools: [], skipped: 0 }),
  '/api/protocol/trpc/portfolio.read': (at) => ({
    address: DEMO_WALLET,
    blockNumber: '98765432',
    asOf: at(0),
    totalUsd: '0',
    unpriced: 0,
    holdings: [],
    pnl: null,
    drawdown: null,
    transfers: [],
    transferCount: 0,
  }),
  '/api/identity/trpc/auth.selfFreezeStatus': () => ({ frozen: false, reason: null, since: null }),
  '/api/identity/trpc/selfFreezeManage.wait': () => ({ waitSeconds: 86_400 }),
  '/api/bank/trpc/payYourself.summary': (at) => ({
    payIn: {
      label: 'TEST',
      chainId: CHAIN_ID,
      token: DEMO_USDC,
      tokenDecimals: 6,
      address: OTHER_WALLET,
      asset: 'USDC',
      confirmations: 12,
    },
    partnerFee: '0',
    realised: { since: at(-30 * DAY), asOf: at(0), amount: '120', owner: DEMO_WALLET },
    moves: [],
    credits: [],
    rule: null,
  }),
  '/api/indexer/trpc/explorer.address.txs': (at) => ({ rows: [], nextCursor: null, traced: true, asOf: at(0), asOfHeight: 98_765_432 }),
  '/api/bank/trpc/spaces.list': (at) => [
    {
      id: GUID(750),
      assetId: 'USDC',
      kind: 'primary',
      name: 'Demo spending account',
      goalTarget: null,
      lockedUntil: null,
      unlocksAt: null,
      unlockRequestedAt: null,
      billsPot: null,
      balance: '750',
      ledgerAccount: null,
      heldAt: {
        label: 'Demo partner',
        asOf: at(0),
        figure: { state: 'known', source: 'Demo partner', amount: '750', asOf: at(0), staleAfterMs: 60_000, reason: null },
      },
    },
  ],
  '/api/bank/trpc/cards.list': () => [
    {
      id: GUID(4821),
      assetId: 'USDC',
      settlementAssetId: 'USDC',
      issuer: 'Demo partner',
      simulated: true,
      panTail: '4821',
      status: 'active',
      cashbackBps: 0,
      perAuthorizationLimit: '500',
      dailyLimit: '1000',
      monthlyLimit: null,
      cashLimit: null,
      online: true,
      contactless: true,
      atm: true,
      abroad: false,
      cardType: 'virtual',
      shippingAddress: null,
      usesAllowed: null,
      designId: null,
      deliverySpeed: null,
      replacesCardId: null,
      replacedByCardId: null,
    },
  ],
};

const deposit = (at, n, amount, msAgo) => ({
  depositRef: `demo-deposit-${n}`,
  txHash: `0x${String(n).padStart(64, '0')}`,
  asset: 'USDC-PERP',
  amount,
  status: 'credited',
  confirmations: 12,
  required: 12,
  reason: null,
  seenAt: at(-msAgo),
  explorerUrl: null,
});
const rest = {
  '/api/v1/venue/deposits': (at) => ({
    venueId: VENUE_ID,
    asOf: at(0),
    value: [deposit(at, 1, '1000', 3 * HOUR), deposit(at, 2, '2500', 4 * DAY)],
  }),
  '/api/v1/venue/withdrawals': (at) => ({
    venueId: VENUE_ID,
    asOf: at(0),
    value: [
      {
        nonce: '3',
        asset: 'USDC',
        amount: '250',
        destination: DEMO_WALLET,
        status: 'done',
        fee: { known: true, value: '1' },
        networkFee: { known: true, value: '0' },
        txHash: `0x${'3'.padStart(64, '0')}`,
        requestedAt: at(-DAY - 2 * HOUR),
        askedAt: at(-DAY - 2 * HOUR),
      },
    ],
  }),
  '/api/v1/venue/withdrawal-terms': (at) => ({
    venueId: VENUE_ID,
    asOf: at(0),
    value: { asset: 'USDC', fee: { known: true, value: '1' }, networkFee: { known: true, value: '0' }, arrivalSeconds: 300 },
  }),
  '/api/v1/venue/vault-holdings': (at) => ({
    venueId: VENUE_ID,
    asOf: at(0),
    value: { positions: [], accountValue: null, transfers: [] },
  }),
  '/api/v1/venue/staking-account': (at) => ({
    venueId: VENUE_ID,
    asOf: at(0),
    value: { asset: 'HYPE', staked: '0', delegations: [], pending: [], arrived: [], rewards: { total: '0', recent: [] } },
  }),
  '/api/v1/venue/session': (at, url) => ({
    venueId: VENUE_ID,
    owner: (url.searchParams.get('owner') ?? '').toLowerCase(),
    current: {
      sessionId: 'demo-session',
      actionKey: 'demo-session-key',
      agentAddress: OTHER_WALLET,
      validUntil: at(20 * HOUR),
      state: 'live',
      replacedBy: null,
      refusal: null,
    },
    asOf: at(0),
  }),
};

export const WALLET_READS = [...Object.keys(trpc), ...Object.keys(rest)];

export function walletAnswer(href, method, { now, status }) {
  const url = new URL(href, 'http://x');
  if (method !== 'GET') return null;
  const at = (ms) => new Date(now + ms).toISOString();
  if (url.pathname === '/api/v1/venue/status' && status?.json)
    return {
      ...status,
      json: {
        ...status.json,
        deposit: {
          chainId: CHAIN_ID,
          token: DEMO_USDC,
          tokenDecimals: 6,
          address: OTHER_WALLET,
          asset: 'USDC-PERP',
          minimum: '5',
          confirmations: 12,
          network: 'Arbitrum Sepolia',
        },
      },
    };
  if (Object.hasOwn(trpc, url.pathname)) return ok(trpc[url.pathname](at));
  if (Object.hasOwn(rest, url.pathname)) return { status: 200, json: rest[url.pathname](at, url) };
  return null;
}
