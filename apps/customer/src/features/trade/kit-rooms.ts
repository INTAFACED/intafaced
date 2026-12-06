/**
 * The trade rooms drawn wholly on the desk's kit (#13988): `app/LegacyRoom.tsx` renders them straight into the app's
 * `main`, with no older wrapper (`.legacy-room`) around them. Every other trade address `TradeRoutes` answers keeps the
 * wrapper until its own room is moved onto the kit; a room moved there is added here, beside its branch in TradeRoutes.
 * `path` is the old route path, with or without its query.
 */
export function tradeRoomOnKit(path: string): boolean {
  const pathname = (path.split(/[?#]/)[0] ?? '').replace(/\/+$/, '');
  if (KIT_PATHS.has(pathname)) return true;
  // Copy and Bots are whole rooms (screens/trade/copybots), each with its own sections under its address.
  return /^\/trade\/(?:copy|bots)(?:\/|$)/.test(pathname);
}

const KIT_PATHS = new Set([
  '/trade/news',
  '/trade/calendar',
  '/trade/risk',
  '/trade/vaults',
  '/trade/staking',
  '/trade/screener',
  '/trade/markets/downloads',
  '/copy/lead/apply',
  '/trade/orders',
]);
