// The only file in this screen that knows where the shared pieces come from: the data layer in ../../data (B3) and the
// feature registry (B2). Home draws from the Volt kit (@intafaced/ui/lit) and its own parts (./volt-parts).

export {
  fmtAmount,
  fmtChangeLine,
  fmtPct,
  fmtUsd,
  classifyRefusal,
  refusalCopy,
  useActivity,
  useFavorites,
  listedCount,
  useMarketCatalogue,
  useMovers,
  useSparklines,
} from '../../data';
export type { ActivityFeed, ActivityItem, Decimal, Loadable, MarketRow, TickerRow } from '../../data';
// One total: Home reads the same source as the Money screen (the bank's valuation, which counts named accounts).
export { moneyUnitOf, useDisplayRate, useHomePortfolio } from '../../features/money/screen/portfolio-source';
export { DerivedTotalTag } from '../../features/money/screen/total-note';
// One row per movement, as the Activity room groups them (an order's fills, holds and fees are one row).
export { groupActivity } from '../../features/money/screen/activity-view';
export { detailHref } from '../../features/money/screen/activity-detail';
export type { HomeHolding, HomePortfolio } from '../../features/money/screen/portfolio-source';
export { compareDecimal, dec, decOrNull, ratio, roundScaled, str, sub, toFixedString } from '../../data/decimal';

export { isHiddenPath } from '../../app/feature-registry';
export { coinHref, defaultDeskPair } from '../../app/navigation';

// The inbox's own row and read, so Home shows the newest notification exactly as Notifications does.
export { NotificationRow } from '../notifications/NotificationRow';
export { useInboxView } from '../notifications/use-notifications';
export type { Notification } from '../notifications/notify-api';
