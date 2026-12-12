import { useState } from 'react';
import type { ApiResult } from '../../../shared/api';
import type { PersonalPayApi } from '../pay-api';
import type { OrderPage, OrderTab } from '../schemas';

type Order = OrderPage['trades'][number];

export function useOrderPages(pay: PersonalPayApi, first: OrderPage, { limit, tab }: { limit: number; tab: OrderTab | undefined }) {
  const [pages, setPages] = useState<Order[][]>([first.trades]);
  const [cursor, setCursor] = useState(first.nextCursor);
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<Extract<ApiResult<unknown>, { ok: false }> | null>(null);
  const rows = pages.flat();
  const older = async () => {
    if (!cursor) return;
    setLoading(true);
    setFailure(null);
    const result = await pay.orderPage({ limit, cursor, tab });
    setLoading(false);
    if (!result.ok) return setFailure(result);
    const seen = new Set(rows.map((row) => row.id));
    setPages((current) => [...current, result.data.trades.filter((row) => !seen.has(row.id))]);
    setCursor(result.data.nextCursor);
  };
  return { pages, rows, older, loading, failure, more: cursor !== null };
}
