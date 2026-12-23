import type { ActivityItem, ActivityKind } from '../../../data/activity';
import { dec, str } from '../../../data/decimal';
import { marketName } from '../../../data/market-name';

const TABS = ['all', 'trades', 'orders', 'deposits', 'transfers', 'fees', 'ledger'] as const;
export type Tab = (typeof TABS)[number];
export type LedgerTab = 'all' | 'deposits' | 'transfers' | 'fees' | 'ledger';

const KINDS: Readonly<Record<Exclude<LedgerTab, 'all' | 'ledger'>, ReadonlySet<ActivityKind>>> = {
  deposits: new Set<ActivityKind>(['deposit', 'welcome_funds']),
  transfers: new Set<ActivityKind>(['transfer_in', 'transfer_out', 'space_move']),
  fees: new Set<ActivityKind>(['fee']),
};

const DEFAULT_TAB: Tab = 'all';

export function tabFromSearch(search: string): Tab {
  const value = new URLSearchParams(search).get('tab');
  return (TABS as readonly string[]).includes(value ?? '') ? (value as Tab) : DEFAULT_TAB;
}

export function assetFromSearch(search: string): string | null {
  const value = new URLSearchParams(search).get('asset')?.trim().toUpperCase();
  return value ? marketName(value) : null;
}

export function fillFromSearch(search: string): string | null {
  const value = new URLSearchParams(search).get('fill')?.trim();
  return value ? value : null;
}

export function entryFromSearch(search: string): string | null {
  const value = new URLSearchParams(search).get('entry')?.trim();
  return value ? value : null;
}
export const entryHref = (id: string): string => `/money/activity?entry=${encodeURIComponent(id)}`;

export function tabHref(tab: Tab, asset: string | null = null): string {
  const query = [tab === DEFAULT_TAB ? null : `tab=${tab}`, asset ? `asset=${encodeURIComponent(asset)}` : null].filter(Boolean).join('&');
  return query ? `/money/activity?${query}` : '/money/activity';
}

const VIEWS = ['trades', 'orders', 'sources'] as const;
export type View = (typeof VIEWS)[number];
export function viewFromSearch(search: string): View | null {
  const value = new URLSearchParams(search).get('view');
  return (VIEWS as readonly string[]).includes(value ?? '') ? (value as View) : null;
}
export const viewHref = (view: View, asset: string | null = null): string =>
  `/money/activity?view=${view}${asset ? `&asset=${encodeURIComponent(asset)}` : ''}`;

export type LedgerEmpty = 'more' | 'asset' | 'tab' | 'all';
export function ledgerEmpty(tab: Tab | 'filtered', asset: string | null, hasMore: boolean): LedgerEmpty {
  if (hasMore && (tab !== 'all' || asset !== null)) return 'more';
  if (asset !== null) return 'asset';
  return tab === 'all' ? 'all' : 'tab';
}

export const FILLS_PAGE = 100;
export type TradesEmpty = 'none' | 'asset' | 'asset-latest';
export function tradesEmpty(asset: string | null, loaded: number): TradesEmpty {
  if (asset === null || loaded === 0) return 'none';
  return loaded >= FILLS_PAGE ? 'asset-latest' : 'asset';
}

export function symbolHasAsset(symbol: string, asset: string): boolean {
  return symbol.replace('-', '/').split('/').includes(asset);
}

export function inTab(item: ActivityItem, tab: LedgerTab): boolean {
  return tab === 'all' || tab === 'ledger' || KINDS[tab].has(item.kind);
}

export function lineGroups(items: ActivityItem[], tab: 'fees' | 'ledger'): ActivityGroup[] {
  return items.filter((item) => inTab(item, tab)).map(single);
}

export interface Money {
  direction: 'in' | 'out';
  asset: string;
  amount: string;
}

export type GroupKind = 'line' | 'trade' | 'cancelled' | 'open';

export interface ActivityGroup {
  id: string;
  kind: GroupKind;
  main: ActivityItem;
  lines: ActivityItem[];
  counter: Money | null;
  notes: Money[];
  fees: Money[];
}

const at = (item: ActivityItem): number => Date.parse(item.postedAt) || 0;
const signed = (item: Pick<ActivityItem, 'direction' | 'amount'>): bigint => {
  const value = dec(item.amount) ?? 0n;
  return item.direction === 'in' ? value : -value;
};
const moneyOf = (asset: string, value: bigint): Money => ({
  direction: value < 0n ? 'out' : 'in',
  asset,
  amount: str(value < 0n ? -value : value),
});
const newest = (lines: ActivityItem[]): ActivityItem => lines.reduce((best, line) => (at(line) > at(best) ? line : best), lines[0]!);
const sum = (lines: ActivityItem[]): bigint => lines.reduce((total, line) => total + signed(line), 0n);
const assetsOf = (lines: ActivityItem[]): string[] => [...new Set(lines.map((line) => line.asset))];

const single = (item: ActivityItem): ActivityGroup => ({
  id: item.id,
  kind: 'line',
  main: item,
  lines: [item],
  counter: null,
  notes: [],
  fees: [],
});

function netMoney(lines: ActivityItem[]): Money[] {
  return assetsOf(lines).flatMap((asset) => {
    const value = sum(lines.filter((line) => line.asset === asset));
    return value === 0n ? [] : [moneyOf(asset, value)];
  });
}

function orderGroups(orderId: string, lines: ActivityItem[]): ActivityGroup[] {
  const fills = lines.filter((line) => line.kind === 'trade' || line.kind === 'convert');
  const holds = lines.filter((line) => line.kind === 'order_hold');
  const releases = lines.filter((line) => line.kind === 'order_release');
  const fees = lines.filter((line) => line.kind === 'fee');
  const id = `order:${orderId}`;

  if (fills.length > 0) {
    const anchor = fills.find((line) => line.direction === 'in') ?? fills[0]!;
    const mainLegs = fills.filter((line) => line.asset === anchor.asset && line.direction === anchor.direction);
    const counterDirection = anchor.direction === 'in' ? 'out' : 'in';
    const counterAsset = fills.find((line) => line.direction === counterDirection && line.asset !== anchor.asset)?.asset;
    const counterLegs = counterAsset ? fills.filter((line) => line.direction === counterDirection && line.asset === counterAsset) : [];
    const used = new Set<ActivityItem>([...mainLegs, ...counterLegs, ...holds, ...releases, ...fees]);
    const main = { ...newest(mainLegs), amount: str(mainLegs.reduce((total, line) => total + (dec(line.amount) ?? 0n), 0n)) };
    return [
      {
        id,
        kind: 'trade',
        main,
        lines: lines.filter((line) => used.has(line)),
        counter: counterLegs.length > 0 ? moneyOf(counterAsset!, sum(counterLegs)) : null,
        notes: [...netMoney(holds), ...netMoney(releases)],
        fees: netMoney(fees),
      },
      ...lines.filter((line) => !used.has(line)).map(single),
    ];
  }

  const money = [...holds, ...releases];
  const assets = assetsOf(money);
  const others = lines.filter((line) => !money.includes(line));
  if (assets.length === 1 && holds.length > 0) {
    const held = -sum(holds);
    const back = sum(releases);
    const asset = assets[0]!;
    if (releases.length > 0 && held > 0n && held === back)
      return [
        {
          id,
          kind: 'cancelled',
          main: { ...newest(releases), kind: 'order_release', direction: 'in', asset, amount: str(back) },
          lines: money,
          counter: null,
          notes: [],
          fees: [],
        },
        ...others.map(single),
      ];
    if (releases.length === 0 && held > 0n)
      return [
        {
          id,
          kind: 'open',
          main: { ...newest(holds), kind: 'order_hold', direction: 'out', asset, amount: str(held) },
          lines: money,
          counter: null,
          notes: [],
          fees: [],
        },
        ...others.map(single),
      ];
  }
  return lines.map(single);
}

export interface Grouped {
  groups: ActivityGroup[];
}

export function groupActivity(items: readonly ActivityItem[], order: 'desc' | 'asc' = 'desc'): Grouped {
  const byOrder = new Map<string, ActivityItem[]>();
  const groups: ActivityGroup[] = [];
  for (const item of items) {
    if (!item.orderId) {
      groups.push(single(item));
      continue;
    }
    const list = byOrder.get(item.orderId);
    if (list) list.push(item);
    else byOrder.set(item.orderId, [item]);
  }
  for (const [orderId, lines] of byOrder) groups.push(...orderGroups(orderId, lines));
  groups.sort((a, b) => (order === 'asc' ? at(a.main) - at(b.main) : at(b.main) - at(a.main)));
  return { groups };
}

export function groupActivityPages(
  items: readonly ActivityItem[],
  pageStarts: readonly number[] | undefined,
  order: 'desc' | 'asc' = 'desc',
): Grouped {
  const starts = [...new Set([0, ...(pageStarts ?? [])])].filter((at) => at >= 0 && at < items.length).sort((a, b) => a - b);
  if (starts.length <= 1) return groupActivity(items, order);
  const groups = starts.flatMap((start, i) => groupActivity(items.slice(start, starts[i + 1] ?? items.length), order).groups);
  return { groups };
}

export function groupInAsset(group: ActivityGroup, asset: string): boolean {
  return group.lines.some((line) => line.asset === asset);
}

export function titleOf(
  item: ActivityItem,
  t: (
    key:
      | 'Deposit'
      | 'Welcome funds'
      | 'Received'
      | 'Sent'
      | 'Trade'
      | 'Convert'
      | 'Fee'
      | 'Payment received'
      | 'Payment sent'
      | 'Withdrawal'
      | 'Moved between your accounts'
      | 'Set aside for an order'
      | 'Returned from an order'
      | 'Moved to savings'
      | 'Back from savings'
      | 'Staked'
      | 'Unstaked'
      | 'Reward'
      | 'Other activity',
  ) => string,
  withHandle: (key: 'Received from {handle}' | 'Sent to {handle}', handle: string) => string,
): string {
  const handle = item.counterparty?.handle ?? null;
  switch (item.kind) {
    case 'deposit':
      return t('Deposit');
    case 'welcome_funds':
      return t('Welcome funds');
    case 'transfer_in':
      return handle ? withHandle('Received from {handle}', handle) : t('Received');
    case 'transfer_out':
      return handle ? withHandle('Sent to {handle}', handle) : t('Sent');
    case 'trade':
      return t('Trade');
    case 'convert':
      return t('Convert');
    case 'fee':
      return t('Fee');
    case 'payment':
      return item.direction === 'in' ? t('Payment received') : t('Payment sent');
    case 'withdrawal':
      return t('Withdrawal');
    case 'space_move':
      return t('Moved between your accounts');
    case 'order_hold':
      return t('Set aside for an order');
    case 'order_release':
      return t('Returned from an order');
    case 'earn':
      return item.direction === 'out' ? t('Moved to savings') : t('Back from savings');
    case 'staking':
      return item.direction === 'out' ? t('Staked') : t('Unstaked');
    case 'reward':
      return t('Reward');
    case 'other':
      return t('Other activity');
  }
}
