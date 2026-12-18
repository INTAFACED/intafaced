import { groupActivity, type ActivityGroup } from './activity-view';
import type { ActivityItem } from '../../../data/activity';

export function idFromPath(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function findGroup(items: readonly ActivityItem[], id: string): ActivityGroup | null {
  if (!id) return null;
  const { groups } = groupActivity(items);
  return (
    groups.find((group) => group.id === id) ??
    groups.find((group) => group.lines.some((line) => line.id === id)) ??
    groups.find((group) => group.lines.some((line) => line.txId === id)) ??
    null
  );
}

export const detailHref = (group: Pick<ActivityGroup, 'id'>): string => `/money/activity/${encodeURIComponent(group.id)}`;

export const DETAIL_MAX_PAGES = 30;

export function sharedOrder(lines: readonly Pick<ActivityItem, 'orderId'>[]): string | null {
  const order = lines[0]?.orderId;
  return order && lines.every((line) => line.orderId === order) ? order : null;
}
