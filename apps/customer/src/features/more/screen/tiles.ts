import {
  ArrowLeftRight,
  ArrowUpFromLine,
  BadgeCheck,
  BookOpen,
  Bell,
  Bot,
  Building2,
  CalendarClock,
  ChartNoAxesColumn,
  ChartPie,
  CircleHelp,
  ClipboardList,
  Coins,
  Fingerprint,
  FlaskConical,
  Gift,
  History,
  GraduationCap,
  Landmark,
  Layers,
  Link2,
  Megaphone,
  Network,
  OctagonAlert,
  Pickaxe,
  Repeat2,
  Rocket,
  ShieldCheck,
  ScrollText,
  SlidersHorizontal,
  Store,
  Target,
  TrendingUp,
  User,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { isHiddenPath } from '../../../app/feature-registry';
import { spotMenuHref, rooms, type Door, type Room } from '../../../app/navigation';
import { bankPath } from '../../../app/rooms/money';
import { TRADE_HISTORY_HREF } from '../../../shared/trade-history';
import { roomStandingBlockers, type Slug as ProtocolSlug } from '../../protocol';
import type { moreCopy } from './copy';

type Key = Exclude<Parameters<typeof moreCopy.t>[0], 'Blocked by'>;

export type Section = 'Your trading' | 'Learn and build' | 'Markets and assets' | 'Money and pay' | 'Rewards' | 'Web3' | 'Help' | 'Account';

export interface Tile {
  id: string;
  href: string;
  icon: LucideIcon;
  title: Key;
  line?: Key;
  section: Section;
  web3?: ProtocolSlug;
}

export const TILES: readonly Tile[] = [
  { id: 'markets', href: '/trade', icon: ChartNoAxesColumn, title: 'Markets tile', line: 'Markets line', section: 'Your trading' },
  {
    id: 'spot',
    href: spotMenuHref,
    icon: TrendingUp,
    title: 'Spot tile',
    line: 'Spot line',
    section: 'Your trading',
  },
  { id: 'buy', href: '/trade/buy', icon: ArrowUpFromLine, title: 'Buy tile', line: 'Buy line', section: 'Your trading' },
  { id: 'convert', href: '/trade/convert', icon: Repeat2, title: 'Convert tile', line: 'Convert line', section: 'Your trading' },
  {
    id: 'repeat-buy',
    href: '/coin/BTC?open=repeat-buy',
    icon: CalendarClock,
    title: 'Repeat buy tile',
    line: 'Repeat buy line',
    section: 'Your trading',
  },
  { id: 'futures', href: '/trade/futures', icon: CalendarClock, title: 'Futures tile', line: 'Futures line', section: 'Your trading' },
  {
    id: 'trading-account',
    href: '/trade/futures?open=account',
    icon: Wallet,
    title: 'Trading account tile',
    line: 'Trading account line',
    section: 'Your trading',
  },
  { id: 'activity', href: '/money/activity', icon: History, title: 'Activity tile', line: 'Activity line', section: 'Your trading' },
  {
    id: 'trade-history',
    href: TRADE_HISTORY_HREF,
    icon: ScrollText,
    title: 'Trade history tile',
    line: 'Trade history line',
    section: 'Your trading',
  },
  { id: 'pnl', href: '/money/pnl', icon: TrendingUp, title: 'Pnl tile', line: 'Pnl line', section: 'Your trading' },
  { id: 'orders', href: '/trade/orders', icon: ClipboardList, title: 'Orders tile', line: 'Orders line', section: 'Your trading' },
  { id: 'positions', href: '/trade/positions', icon: Layers, title: 'Positions tile', line: 'Positions line', section: 'Your trading' },
  { id: 'journal', href: '/trade/journal', icon: BookOpen, title: 'Journal tile', line: 'Journal line', section: 'Your trading' },
  { id: 'risk', href: '/trade/risk/rules', icon: OctagonAlert, title: 'Risk tile', line: 'Risk line', section: 'Your trading' },
  { id: 'academy', href: '/academy', icon: GraduationCap, title: 'Academy tile', line: 'Academy line', section: 'Learn and build' },
  { id: 'agents', href: '/agents', icon: Bot, title: 'Agents tile', line: 'Agents line', section: 'Learn and build' },
  { id: 'quant', href: '/quant', icon: FlaskConical, title: 'Quant tile', line: 'Quant line', section: 'Learn and build' },
  { id: 'blueprint', href: '/blueprint', icon: Fingerprint, title: 'Blueprint tile', line: 'Blueprint line', section: 'Learn and build' },
  { id: 'market', href: '/market', icon: Store, title: 'Market tile', line: 'Market line', section: 'Markets and assets' },
  { id: 'launch', href: '/launch', icon: Rocket, title: 'Launch tile', line: 'Launch line', section: 'Markets and assets' },
  { id: 'token', href: '/token', icon: Coins, title: 'Token tile', line: 'Token line', section: 'Markets and assets' },
  { id: 'mining', href: '/mining', icon: Pickaxe, title: 'Mining tile', line: 'Mining line', section: 'Markets and assets' },
  { id: 'bank', href: '/bank', icon: Landmark, title: 'Bank tile', line: 'Bank line', section: 'Money and pay' },
  { id: 'spaces', href: bankPath('spaces'), icon: Wallet, title: 'Spaces tile', line: 'Spaces line', section: 'Money and pay' },
  { id: 'merchant', href: '/pay/merchant', icon: Building2, title: 'Merchant tile', line: 'Merchant line', section: 'Money and pay' },
  { id: 'p2p', href: '/p2p', icon: Users, title: 'P2P tile', line: 'P2P line', section: 'Money and pay' },
  { id: 'promotions', href: '/uc/promotion', icon: Gift, title: 'Promotions tile', line: 'Promotions line', section: 'Rewards' },
  { id: 'campaigns', href: '/campaigns', icon: Megaphone, title: 'Campaigns tile', line: 'Campaigns line', section: 'Rewards' },
  { id: 'dex', href: '/dex', icon: ArrowLeftRight, title: 'DEX tile', section: 'Web3', web3: 'dex' },
  { id: 'chain', href: '/chain', icon: Link2, title: 'Chain tile', section: 'Web3', web3: 'chain' },
  { id: 'protocol', href: '/protocol', icon: Network, title: 'Protocol tile', section: 'Web3', web3: 'protocol' },
  { id: 'predict', href: '/predict', icon: Target, title: 'Predict tile', line: 'Predict line', section: 'Web3' },
  { id: 'help', href: '/support', icon: CircleHelp, title: 'Help tile', line: 'Help line', section: 'Help' },
  {
    id: 'overview',
    href: '/money?at=trading',
    icon: ChartPie,
    title: 'Overview tile',
    line: 'Overview line',
    section: 'Account',
  },
  { id: 'account', href: '/uc/account', icon: User, title: 'Account tile', line: 'Account line', section: 'Account' },
  { id: 'security', href: '/uc/safe', icon: ShieldCheck, title: 'Security tile', line: 'Security line', section: 'Account' },
  {
    id: 'verification',
    href: '/verification',
    icon: BadgeCheck,
    title: 'Verification tile',
    line: 'Verification line',
    section: 'Account',
  },
  { id: 'display', href: '/view', icon: SlidersHorizontal, title: 'Display tile', line: 'Display line', section: 'Account' },
  {
    id: 'notifications',
    href: '/notifications',
    icon: Bell,
    title: 'Notifications tile',
    line: 'Notifications line',
    section: 'Account',
  },
];

export const SECTIONS: readonly Section[] = [
  'Your trading',
  'Learn and build',
  'Markets and assets',
  'Money and pay',
  'Rewards',
  'Web3',
  'Help',
  'Account',
];

export interface Live {
  hidden: (path: string) => boolean;
}
const registry: Live = { hidden: isHiddenPath };

export function sectionId(section: Section): string {
  return `more-${section.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
}

export function visibleSections(live: Live = registry, tiles: readonly Tile[] = TILES): Array<{ section: Section; tiles: Tile[] }> {
  return SECTIONS.map((section) => ({
    section,
    tiles: tiles.filter((tile) => tile.section === section && !live.hidden(tile.href)),
  })).filter((group) => group.tiles.length > 0);
}

export type ServiceGroupId = Door | 'Account' | 'Web3' | 'Information';
export interface ServiceGroup {
  id: ServiceGroupId;
  rooms: Room[];
}
const GROUP_ORDER: readonly ServiceGroupId[] = ['Home', 'Money', 'Trade', 'Pay', 'More', 'Web3', 'Account', 'Information'];
function groupOf(room: Room): ServiceGroupId | undefined {
  if (room.alias || room.hidden || room.area === 'team' || /[:*]/.test(room.path)) return undefined;
  if (room.business && room.path !== '/pay/merchant' && room.path !== '/bank/business') return undefined;
  if (room.area === 'public') return 'Information';
  if (room.area === 'web3') return 'Web3';
  if (room.area === 'person') return 'Account';
  return room.door;
}

export function allServices(live: Live = registry, source: readonly Room[] = rooms): ServiceGroup[] {
  const groups = new Map<ServiceGroupId, Room[]>();
  const seen = new Set<string>();
  for (const room of source) {
    const id = groupOf(room);
    if (!id || seen.has(room.path) || live.hidden(room.path)) continue;
    seen.add(room.path);
    groups.set(id, [...(groups.get(id) ?? []), room]);
  }
  return GROUP_ORDER.flatMap((id) => (groups.has(id) ? [{ id, rooms: groups.get(id)! }] : []));
}

export function web3TileBlockers(slug: ProtocolSlug): Array<Extract<Key, `Blocker ${string}`>> {
  return roomStandingBlockers(slug).map((code) => `Blocker ${code}` as Extract<Key, `Blocker ${string}`>);
}
