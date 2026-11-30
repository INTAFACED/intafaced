// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { BANK_PORTFOLIO_BALANCE_ENTRIES } from '@intafaced/contracts/bank-portfolio-procedures';
import { gapSentence, useBalanceEntries, type BalanceEntriesState } from './balance-entries-source';

const row = (txId: string) => ({
  entryId: null,
  txId,
  accountId: 'main',
  reason: 'x',
  direction: 'debit' as const,
  amount: '1',
  postedAt: '2026-10-01T00:00:00.000Z',
});

const call = vi.hoisted(() => vi.fn());
vi.mock('../../features/session/session', () => {
  const session = { api: { call }, userId: 'test-user' };
  return { useSession: () => session };
});

const firstPage = {
  ok: true,
  data: {
    assetId: 'USDT',
    nextCursor: '50',
    entries: Array.from({ length: 50 }, (_, i) => row(String(i))),
    sumCheck: { ok: true, entriesSum: '51', balance: '51', entryCount: 51 },
  },
};

async function firstPageThenMore(more: unknown): Promise<() => BalanceEntriesState> {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  call.mockReset().mockResolvedValueOnce(firstPage).mockResolvedValueOnce(more);
  let state!: BalanceEntriesState;
  function Probe() {
    state = useBalanceEntries('USDT', null);
    return null;
  }
  const root = createRoot(document.createElement('div'));
  unmount = () => act(async () => root.unmount());
  await act(async () => root.render(createElement(Probe)));
  if (state.status !== 'ready') throw new Error(`Expected the first page, got ${state.status}`);
  await act(async () => {
    if (state.status === 'ready') state.loadMore();
  });
  expect(call).toHaveBeenLastCalledWith(BANK_PORTFOLIO_BALANCE_ENTRIES, { assetId: 'USDT', limit: 50, cursor: '50' });
  return () => state;
}

let unmount: (() => Promise<void>) | null = null;
afterEach(async () => {
  await unmount?.();
  unmount = null;
  vi.unstubAllGlobals();
});

it('a failed sum check on Load more removes the verified list (#9754)', async () => {
  const detail = 'The entries add up to 51 USDT but the balance is 52 USDT, a gap of -1';
  const state = await firstPageThenMore({
    ok: false,
    status: 412,
    reason: 'error',
    code: 'portfolio.entries_do_not_sum',
    message: detail,
  });
  expect(state()).toEqual({ status: 'refused', code: 'portfolio.entries_do_not_sum', detail: gapSentence(detail) });
});

it('a Load more that does not arrive keeps the verified list and says the page failed', async () => {
  const state = await firstPageThenMore({ ok: false, reason: 'network' });
  expect(state()).toMatchObject({ status: 'ready', moreFailed: true, loadingMore: false, hasMore: true });
  const ready = state();
  if (ready.status !== 'ready') throw new Error('Expected the list to stay');
  expect(ready.rows).toHaveLength(50);
});
