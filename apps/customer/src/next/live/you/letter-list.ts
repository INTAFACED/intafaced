import { SUPPORT_LIST_MINE } from '@intafaced/contracts/support-customer-procedures';
import type { SupportTicket } from '@intafaced/contracts/support';
import type { ApiClient } from '../../../shared/api';
import type { Letter } from '../../plug/letters';
import { live, map, type Store } from '../store';
import type { MakeOwn } from './reads';

const LIST_MS = 30_000;
export const MOST = 200;
export const numberOf = (id: string): string => `#${id.replace(/-/g, '').slice(0, 8).toUpperCase()}`;

export const letterOf = (
  row: Pick<SupportTicket, 'id' | 'subject' | 'body' | 'status' | 'customerStatus' | 'createdAt' | 'updatedAt'>,
): Letter => ({
  id: row.id,
  number: numberOf(row.id),
  title: row.subject,
  words: row.body,
  at: Date.parse(row.createdAt),
  changed: Date.parse(row.updatedAt),
  is:
    row.status === 'closed'
      ? 'over'
      : row.status === 'resolved'
        ? 'settled'
        : row.customerStatus === 'awaiting_reply'
          ? 'answered'
          : 'with us',
});

export interface LetterDeps {
  api: () => ApiClient;
  userId: Store<string | null>;
  own: MakeOwn;
}

/** The inbox and a letter's replies share one list, including its refresh after a write. */
export function createLetterList({ api, userId, own }: LetterDeps) {
  const who = (): string => userId.read() ?? '';
  const mine = own(
    'letters',
    (signal) => api().call(SUPPORT_LIST_MINE, { limit: MOST }, { signal, accept: (rows) => rows.every((row) => row.userId === who()) }),
    LIST_MS,
    'Your letters can’t be read right now.',
  );
  return {
    again: mine.again,
    list: live<readonly Letter[]>(
      (get) => get(userId) ?? '',
      (get) => map(get(mine.now), (rows) => rows.map(letterOf).sort((a, b) => b.changed - a.changed)),
    ),
  };
}
