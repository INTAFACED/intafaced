import { betaHides, betaRooms, type BetaRooms } from '../../app/beta-volt';
import { matchPath } from '../../app/path-match';

type Web3Room = 'wallet';

export const WALLET_SECTIONS = {
  overview: '/wallet',
  send: '/wallet/send',
  venue: '/wallet/venue',
  embedded: '/wallet/embedded',
} as const;
export type WalletSection = keyof typeof WALLET_SECTIONS;
export function walletSections(list: BetaRooms | undefined = betaRooms()): WalletSection[] {
  return (Object.keys(WALLET_SECTIONS) as WalletSection[]).filter((id) => !betaHides(WALLET_SECTIONS[id], list));
}

interface Web3Route {
  path: string;
  room: Web3Room;
  wallet: WalletSection;
}

export const WEB3_ROUTES: readonly Web3Route[] = (Object.entries(WALLET_SECTIONS) as [WalletSection, string][]).map(([wallet, path]) => ({
  path,
  room: 'wallet' as const,
  wallet,
}));

interface Web3Match {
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
