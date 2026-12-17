import { useMemo } from 'react';
import { useHeldBy } from '../../../../shared/held';
import { dateRange, type ListFilters } from '../ui/FilterRow';
import type { ListQuery } from './api';

export function useListQuery(filters: ListFilters, fresh: ListQuery = {}): ListQuery & Record<string, string> {
  const { date, from, to, status, asset, search } = filters;
  const extra = useHeldBy(fresh, JSON.stringify(fresh));
  return useMemo(() => {
    const range = dateRange(date, Date.now(), { from, to });
    return {
      ...(status ? { status } : {}),
      ...(asset ? { assetId: asset } : {}),
      ...(search.trim() ? { search: search.trim() } : {}),
      ...(range.from ? { from: range.from } : {}),
      ...(range.to ? { to: range.to } : {}),
      ...extra,
    } as ListQuery & Record<string, string>;
  }, [date, from, to, status, asset, search, extra]);
}
