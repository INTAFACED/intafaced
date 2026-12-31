/** Where the page is that shows every trade of a trading record. The front door says it, and while it doesn't, nothing leads there. */
import { useEffect, useState } from 'react';

let known: Promise<string | null> | null = null;
async function ask(): Promise<string | null> {
  const answer = await fetch('/api/rooms', { signal: AbortSignal.timeout(5_000) }),
    said: unknown = await answer.json(),
    rooms = typeof said === 'object' && said !== null && 'rooms' in said && Array.isArray(said.rooms) ? said.rooms : [],
    page: unknown = rooms.find((one) => one?.name === 'record')?.page;
  return typeof page === 'string' && URL.canParse(page) && new URL(page).protocol === 'https:' ? new URL(page).origin : null;
}
/** The address of one record. Null: not known, or not running now. */
export function useRecordPage(id: string): string | null {
  const [at, set] = useState<string | null>(null);
  useEffect(() => {
    let here = true;
    known ??= ask().catch(() => null);
    void known.then((page) => {
      // Asked again by whoever looks next.
      if (page === null) known = null;
      if (here) set(page);
    });
    return () => void (here = false);
  }, []);
  return at === null ? null : `${at}/#${encodeURIComponent(id)}`;
}
