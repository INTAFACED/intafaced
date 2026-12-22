import { useMemo } from 'react';
import { APP_CHAIN_ID } from '../../protocol';
import { useVenueMode } from '../../trade';
import { detailHref } from './activity-detail';
import { ledgerEntries, sourceEntries, type Entry } from './activity-entries';
import { NO_FILTERS } from './activity-filter';
import { activityPageCopy } from './activity-page-copy';
import { useActivityReading } from './activity-reading';
import { entryHref, groupActivity } from './activity-view';
import { moneyCopy } from './copy';

const NO_NOTES: ReadonlyMap<string, string> = new Map();

export type EveryEntry = { entries: readonly Entry[]; state: 'reading' | 'ready' | 'part' };

/** The entries Money > Activity lists, for a place that has no wallet connection of its own. */
export function useEveryEntry(owner: string | null, asked: boolean): EveryEntry {
  const { t } = activityPageCopy.useCopy();
  const { t: bankWords } = moneyCopy.useCopy();
  const mode = useVenueMode(!asked);
  const status = mode.mode === 'on' && mode.status.available ? mode.status : null;
  const {
    lines,
    venueOrders,
    bank,
    asked: parts,
  } = useActivityReading({
    status,
    chainId: status?.chainId ?? APP_CHAIN_ID,
    owner: status ? owner : null,
    filters: NO_FILTERS,
  });
  const feed = bank.status === 'ready' ? bank.data.items : null;
  const settled = asked && mode.mode !== 'checking';
  const entries = useMemo(() => {
    if (!settled) return [];
    if (status) return sourceEntries(lines, { owner, orders: venueOrders, notes: NO_NOTES, t, bank: bankWords });
    return feed ? ledgerEntries(groupActivity(feed).groups, { t, bank: bankWords }) : [];
  }, [settled, status, lines, owner, venueOrders, feed, t, bankWords]);
  if (!settled) return { entries, state: 'reading' };
  if (!status) return { entries, state: bank.status === 'loading' ? 'reading' : bank.status === 'error' ? 'part' : 'ready' };
  if (parts.some((part) => part.state === 'reading')) return { entries, state: 'reading' };
  return { entries, state: parts.some((part) => part.state === 'unread' || (part.state === 'read' && part.missing)) ? 'part' : 'ready' };
}

/** While balances are hidden no word that holds an amount counts, or typing a number would tell what is masked. */
export function entrySays(entry: Entry, hidden: boolean): string {
  const names = [entry.title, entry.status, entry.kind.replaceAll('_', ' '), ...entry.assets, entry.ref, entry.sourceName];
  return [...names, hidden ? null : entry.words].filter(Boolean).join(' ').toLowerCase();
}

export const hrefOfEntry = (entry: Entry): string => (entry.group ? detailHref(entry.group) : entryHref(entry.id));
