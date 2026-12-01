import { useRef, useState } from 'react';
import { useResource } from '../../shared/resource';
import { useSession } from '../../features/session/session';
import { classifyFailure } from '../../data/poll';
import { BALANCE_ENTRIES_PAGE, type BalanceEntriesPage, type BalanceEntryRow } from './balance-entries-model';
import { BANK_PORTFOLIO_BALANCE_ENTRIES } from '@intafaced/contracts/bank-portfolio-procedures';

const MISMATCH = 'portfolio.entries_do_not_sum';

/** The bank's sentence naming the gap, without the trailing code. Null if it does not look like one: nothing is made up. */
export function gapSentence(message: string): string | null {
  const text = message.replace(/\s*\(portfolio\.entries_do_not_sum\)\s*$/, '').trim();
  return /^The entries add up to .+ a gap of \S+$/.test(text) ? text : null;
}

export type BalanceEntriesState =
  | { status: 'loading' }
  | { status: 'refused'; code: string; /** The bank's own sentence when it carries the gap, else null. */ detail: string | null }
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

/**
 * `bank.portfolio.balanceEntries` for one coin, newest first, one more page each time `loadMore` is called. The bank checks the
 * whole history against the live balance on every page, so a page that arrives has passed the check; one that does not is a
 * refusal and no list, even after earlier pages were shown. Only a later page that did not arrive keeps the list. Never polls: a list that moves under the reader's finger helps nobody.
 */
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
  // Later pages belong to the first page they follow: another coin, account or person, or a new start, drops them.
  const [more, setMore] = useState<More | null>(null);
  const following = useRef(page);
  following.current = page;
  const busy = useRef<BalanceEntriesPage | null>(null);

  if (first.resource.status === 'loading') return { status: 'loading' };
  if (first.resource.status === 'failed') {
    const result = first.resource.failure;
    const failure = classifyFailure(result);
    return failure.kind === 'refused'
      ? { status: 'refused', code: failure.code, detail: failure.code === MISMATCH ? gapSentence(result.message) : null }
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

/** What the list shows after its first page: the rows so far, where the next page starts, and how the last ask went. */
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
