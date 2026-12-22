import { keyOf } from '../../../shared/object-key';
import type { ActivityFilters } from './activity-filter';

export type ActivityVisit = {
  entry: string;
  href: string;
  filters: ActivityFilters;
  byTax: boolean;
  limit: number;
};

const inMemoryVisits = new WeakMap<object, { scope: string; visit: ActivityVisit }>();

const visitKey = (visit: ActivityVisit) => [performance.timeOrigin, keyOf(visit)].join('/');

export function rememberActivity(client: object, scope: string, visit: ActivityVisit) {
  try {
    history.replaceState({ ...history.state, activityReturn: visitKey(visit) }, '');
    inMemoryVisits.set(client, { scope, visit });
  } catch {
    return;
  }
}

export function previousActivity(client: object, scope: string): ActivityVisit | null {
  const saved = inMemoryVisits.get(client);
  if (!saved || saved.scope !== scope || typeof history === 'undefined') return null;
  return history.state?.activityReturn === visitKey(saved.visit) ? saved.visit : null;
}
