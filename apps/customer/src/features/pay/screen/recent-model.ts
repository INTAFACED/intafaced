import type { ActivityItem } from './deps';
import { contactLabel, type Contact } from './deps';

export const PAY_SENT_EVENT = 'intafaced:pay-sent';

const RECENT_PAYMENTS = 5;
const RECENT_RECIPIENTS = 6;

const isPersonalTransfer = (item: ActivityItem): boolean => item.kind === 'transfer_in' || item.kind === 'transfer_out';

export function recentPayments(items: readonly ActivityItem[], limit = RECENT_PAYMENTS): ActivityItem[] {
  const seen = new Set<string>();
  const rows: ActivityItem[] = [];
  for (const item of items) {
    if (!isPersonalTransfer(item) || seen.has(item.id)) continue;
    seen.add(item.id);
    rows.push(item);
    if (rows.length >= limit) break;
  }
  return rows;
}

export const receiptHref = (item: Pick<ActivityItem, 'id'>): string => `/money/activity/${encodeURIComponent(item.id)}`;

export const counterpartyHandle = (item: ActivityItem): string | null => item.counterparty?.handle ?? null;

export interface Recipient {
  label: string;
  to: string;
}

export function recentRecipients(items: readonly ActivityItem[], remembered: readonly Contact[], limit = RECENT_RECIPIENTS): Recipient[] {
  const out: Recipient[] = [];
  const seen = new Set<string>();
  const add = (label: string, to: string, key: string) => {
    if (seen.has(key) || out.length >= limit) return;
    seen.add(key);
    out.push({ label, to });
  };
  for (const item of items) {
    if (item.kind !== 'transfer_out') continue;
    const handle = counterpartyHandle(item);
    if (handle) add(`@${handle}`, handle, handle.toLowerCase());
  }
  for (const contact of remembered) {
    const key = contact.handle ? contact.handle.toLowerCase() : contact.userId.toLowerCase();
    add(contactLabel(contact), contact.handle ?? contact.userId, key);
  }
  return out;
}

export const paymentsEmpty = (hasMore: boolean): 'older' | 'none' => (hasMore ? 'older' : 'none');

export function unnamedSends(items: readonly ActivityItem[], limit = 3): ActivityItem[] {
  const seen = new Set<string>();
  const rows: ActivityItem[] = [];
  for (const item of items) {
    if (item.kind !== 'transfer_out' || counterpartyHandle(item) || seen.has(item.id)) continue;
    seen.add(item.id);
    rows.push(item);
    if (rows.length >= limit) break;
  }
  return rows;
}
