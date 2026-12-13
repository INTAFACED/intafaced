import { betaHides, betaRooms, type BetaRooms } from '../../app/beta-volt';
import { matchPath } from '../../app/path-match';

export type Web3Room = 'dex' | 'chain' | 'protocol' | 'wallet';
export type PendingBlocker = 'indexer' | 'wallet' | 'chain';
export type PendingPage = 'poolNew' | 'poolDetail' | 'positionDetail' | 'blockDetail' | 'txDetail' | 'validatorDetail';

export const WALLET_SECTIONS = {
  overview: '/wallet',
  activity: '/wallet/activity',
  send: '/wallet/send',
  receive: '/wallet/receive',
  scan: '/wallet/scan',
  claimLinks: '/wallet/claim-links',
  addressBook: '/wallet/address-book',
  approvals: '/wallet/approvals',
  sessionKeys: '/wallet/session-keys',
  accounts: '/wallet/accounts',
  safety: '/wallet/safety',
  tracker: '/wallet/track',
  venue: '/wallet/venue',
  embedded: '/wallet/embedded',
} as const;
export type WalletSection = keyof typeof WALLET_SECTIONS;
export function walletSections(list: BetaRooms | undefined = betaRooms()): WalletSection[] {
  return (Object.keys(WALLET_SECTIONS) as WalletSection[]).filter((id) => !betaHides(WALLET_SECTIONS[id], list));
}

export interface Web3Route {
  path: string;
  room: Web3Room;
  tab?: string;
  wallet?: WalletSection;
  walletGroup?: true;
  walletClaim?: true;
  tokens?: 'list' | 'detail';
  orders?: true;
  pool?: 'detail';
  contract?: true;
  walletToken?: true;
  walletConvention?: true;
  explorer?: 'address' | 'watchlist' | 'block' | 'tx';
  liquidity?: 'new' | 'add' | 'positions' | 'position';
  param?: { name: string; shape: RegExp };
  pending?: { page: PendingPage; blocker: PendingBlocker; param?: { name: string; shape: RegExp } };
}

const digits = /^\d{1,15}$/;
const txHash = /^0x[0-9a-fA-F]{64}$/;
export const ADDRESS_SHAPE = /^0x[0-9a-fA-F]{40}$/;
const id = /^[A-Za-z0-9_.:-]{1,128}$/;
const POSITION_ID = /^0x[0-9a-fA-F]{40}:0x[0-9a-fA-F]{40}$/;
export const WALLET_GROUP_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const walletGroupPath = (groupId: string) => `/wallet/groups/${encodeURIComponent(groupId)}`;

export const WEB3_ROUTES: readonly Web3Route[] = [
  { path: '/dex', room: 'dex', tab: 'swap' },
  { path: '/dex/pools', room: 'dex', tab: 'pools' },
  { path: '/dex/pools/new', room: 'dex', liquidity: 'new' },
  { path: '/dex/pools/:poolId', room: 'dex', pool: 'detail', param: { name: 'poolId', shape: ADDRESS_SHAPE } },
  { path: '/dex/pools/:poolId/add', room: 'dex', liquidity: 'add', param: { name: 'poolId', shape: ADDRESS_SHAPE } },
  { path: '/dex/positions', room: 'dex', liquidity: 'positions' },
  { path: '/dex/positions/:positionId', room: 'dex', liquidity: 'position', param: { name: 'positionId', shape: POSITION_ID } },
  { path: '/dex/tokens', room: 'dex', tokens: 'list' },
  { path: '/dex/tokens/:address', room: 'dex', tokens: 'detail' },
  { path: '/dex/venue', room: 'dex', tab: 'venue' },
  { path: '/dex/lend', room: 'dex', tab: 'lend' },
  { path: '/dex/orders', room: 'dex', orders: true },
  ...(Object.entries(WALLET_SECTIONS) as [WalletSection, string][]).map(([wallet, path]) => ({ path, room: 'wallet' as const, wallet })),
  { path: '/wallet/groups/:groupId', room: 'wallet', walletGroup: true },
  { path: '/wallet/tokens/:token', room: 'wallet', walletToken: true, param: { name: 'token', shape: ADDRESS_SHAPE } },
  { path: '/wallet/conventions/:convention', room: 'wallet', walletConvention: true },
  { path: '/wallet/claim/:linkId', room: 'wallet', walletClaim: true, param: { name: 'linkId', shape: ADDRESS_SHAPE } },
  { path: '/chain', room: 'chain', tab: 'status' },
  { path: '/chain/blocks', room: 'chain', tab: 'blocks' },
  { path: '/chain/blocks/:height', room: 'chain', explorer: 'block', param: { name: 'height', shape: digits } },
  { path: '/chain/tx/:hash', room: 'chain', explorer: 'tx', param: { name: 'hash', shape: txHash } },
  { path: '/chain/address/:address', room: 'chain', explorer: 'address' },
  { path: '/chain/watchlist', room: 'chain', explorer: 'watchlist' },
  { path: '/chain/validators', room: 'chain', tab: 'validators' },
  {
    path: '/chain/validators/:validatorId',
    room: 'chain',
    pending: { page: 'validatorDetail', blocker: 'chain', param: { name: 'validatorId', shape: id } },
  },
  { path: '/chain/audit', room: 'chain', tab: 'audit' },
  { path: '/protocol', room: 'protocol', tab: 'overview' },
  { path: '/protocol/contracts', room: 'protocol', tab: 'contracts' },
  { path: '/protocol/contracts/:address', room: 'protocol', contract: true, param: { name: 'address', shape: ADDRESS_SHAPE } },
  { path: '/protocol/rails', room: 'protocol', tab: 'rails' },
  { path: '/protocol/audit', room: 'protocol', tab: 'audit' },
];

export interface Web3Match {
  route: Web3Route;
  params: Record<string, string>;
}
export function matchWeb3Route(path: string): Web3Match | undefined {
  for (const route of WEB3_ROUTES) {
    const params = matchPath(route.path, path.length > 1 ? path.replace(/\/+$/, '') : path);
    if (params) return { route, params };
  }
  return undefined;
}

export function isWeb3Path(path: string): boolean {
  return /^\/(?:dex|chain|protocol|wallet)(?:\/|$)/.test(path);
}
