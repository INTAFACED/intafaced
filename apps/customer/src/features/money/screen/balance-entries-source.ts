import { useRef, useState } from 'react';
import { useResource } from '../../../shared/resource';
import { useSession } from '../../session';
import { classifyFailure } from '../../../data/poll';
import type { Refused } from '../../../data';
import { BALANCE_ENTRIES_PAGE, type BalanceEntriesPage, type BalanceEntryRow } from './balance-entries-model';
import { BANK_PORTFOLIO_BALANCE_ENTRIES } from '@intafaced/contracts/bank-portfolio-procedures';

const MISMATCH = 'portfolio.entries_do_not_sum';

function gapSentence(message: string): string | null {
  const text = message.replace(/\s*\(portfolio\.entries_do_not_sum\)\s*$/, '').trim();
  return /^The entries add up to .+ a gap of \S+$/.test(text) ? text : null;
}

export type BalanceEntriesState =
  | { status: 'loading' }
  | ({ status: 'refused'; detail: string | null } & Refused)
  | { status: 'error'; retry: () => void }
  | {
      status: 'ready';
      rows: BalanceEntryRow[];
      check: BalanceEntriesPage['sumCheck'];
      hasMore: boolean;
      loadingMore: boolean;
      moreFailed: boolean;
      loadMore: () => void;
    };

export function useBalanceEntries(assetId: string, accountId: string | null): BalanceEntriesState {
  const { api, userId } = useSession();
  const ask = (next: string | null) =>
    api.call(BANK_PORTFOLIO_BALANCE_ENTRIES, {
      assetId,
      limit: BALANCE_ENTRIES_PAGE,
      ...(accountId ? { accountId } : {}),
      ...(next ? { cursor: next } : {}),
    });
  const first = useResource(() => ask(null), `balance-entries:${userId}:${assetId}:${accountId ?? ''}`);
  const page = first.resource.status === 'ready' ? first.resource.data : null;
  const [more, setMore] = useState<More | null>(null);
  const following = useRef(page);
  following.current = page;
  const busy = useRef<BalanceEntriesPage | null>(null);

  if (first.resource.status === 'loading') return { status: 'loading' };
  if (first.resource.status === 'failed') {
    const result = first.resource.failure;
    const failure = classifyFailure(result);
    return failure.kind === 'refused'
      ? { status: 'refused', code: failure.code, gap: failure.gap, detail: failure.code === MISMATCH ? gapSentence(result.message) : null }
      : { status: 'error', retry: first.reload };
  }
  const base = page!;
  const shown = more?.after === base ? more : opened(base);
  if (shown.refused) return { status: 'refused', ...shown.refused };

  const loadMore = () => {
    if (busy.current === base || shown.cursor === null) return;
    busy.current = base;
    setMore({ ...shown, loadingMore: true, moreFailed: false });
    void ask(shown.cursor).then((result) => {
      if (following.current !== base) return;
      busy.current = null;
      if (result.ok) {
        setMore((prev) => {
          const held = prev?.after === base ? prev : opened(base);
          const seen = new Set(held.rows.map(rowKey));
          const fresh = result.data.entries.filter((r) => !seen.has(rowKey(r)));
          return {
            after: base,
            rows: [...held.rows, ...fresh],
            cursor: result.data.nextCursor,
            check: result.data.sumCheck,
            loadingMore: false,
            moreFailed: false,
            refused: null,
          };
        });
        return;
      }
      const failure = classifyFailure(result);
      const sumCheckFailed = failure.kind === 'refused' && failure.code === MISMATCH;
      setMore((prev) => {
        const held = prev?.after === base ? prev : opened(base);
        if (!sumCheckFailed) return { ...held, loadingMore: false, moreFailed: true };
        return { ...held, loadingMore: false, refused: { code: MISMATCH, detail: gapSentence(result.message) } };
      });
    });
  };

  return {
    status: 'ready',
    rows: shown.rows,
    check: shown.check,
    hasMore: shown.cursor !== null,
    loadingMore: shown.loadingMore,
    moreFailed: shown.moreFailed,
    loadMore,
  };
}

type More = {
  after: BalanceEntriesPage;
  rows: BalanceEntryRow[];
  cursor: string | null;
  check: BalanceEntriesPage['sumCheck'];
  loadingMore: boolean;
  moreFailed: boolean;
  refused: { code: string; detail: string | null } | null;
};

const rowKey = (r: BalanceEntryRow) => `${r.accountId}:${r.txId}:${r.entryId ?? r.direction + r.amount}`;

const opened = (page: BalanceEntriesPage): More => ({
  after: page,
  rows: page.entries,
  cursor: page.nextCursor,
  check: page.sumCheck,
  loadingMore: false,
  moreFailed: false,
  refused: null,
});
