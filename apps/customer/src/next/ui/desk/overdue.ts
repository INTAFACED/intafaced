import { useEffect, useState } from 'react';
import type { Hold } from '../../plug';

/** What was sent a moment ago is only on its way. From here on its answer stays away, and that is said. Nothing new goes out in either case. */
export const OVERDUE_MS = 5000;

/** The ones of `holds` whose answer stays away. */
export function useOverdue(holds: readonly Hold[] | null | undefined): readonly Hold[] {
  const [now, look] = useState(Date.now);
  const next = Math.min(...(holds ?? []).map(({ since }) => since + OVERDUE_MS).filter((at) => at > now));
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => look(Date.now()), Math.max(0, next - Date.now()));
    return () => clearTimeout(timer);
  }, [next]);
  return (holds ?? []).filter(({ since }) => since + OVERDUE_MS <= now);
}
