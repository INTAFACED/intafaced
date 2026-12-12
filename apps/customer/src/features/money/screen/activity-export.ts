import { useRef, useState } from 'react';
import { useWhenSet } from '../../../shared/outside';
import type { ActivityFeed } from './deps';
import { csvFileName } from './activity-csv';
import { saveText } from './CsvExport';

const EXPORT_MAX_PAGES = 100;
export type ExportSaid = { state: 'idle' | 'loading' | 'done' | 'nothing' | 'failed'; count: number };
export type Exporter = { said: ExportSaid; press: () => void; cancel: () => void };

export function useActivityExport({ feed, count, make }: { feed: ActivityFeed | null; count: number; make: () => string }): Exporter {
  const [said, setSaid] = useState<ExportSaid>({ state: 'idle', count: 0 });
  const pages = useRef(0);
  const latest = useRef({ count, make });
  latest.current = { count, make };

  function save() {
    const { count, make } = latest.current;
    if (count === 0) return setSaid({ state: 'nothing', count: 0 });
    try {
      saveText(make(), csvFileName(new Date()));
      setSaid({ state: 'done', count });
    } catch {
      setSaid({ state: 'failed', count: 0 });
    }
  }

  useWhenSet(said.state === 'loading' ? feed : null, (feed) => {
    if (feed.moreFailed) return setSaid({ state: 'failed', count: 0 });
    if (feed.loadingMore) return;
    if (feed.hasMore && pages.current < EXPORT_MAX_PAGES) {
      pages.current += 1;
      feed.loadMore();
      return;
    }
    if (feed.hasMore) return setSaid({ state: 'failed', count: 0 });
    save();
  });

  return {
    said,
    cancel: () => setSaid({ state: 'idle', count: 0 }),
    press: () => {
      if (said.state === 'loading') return;
      pages.current = 0;
      if (feed?.hasMore) setSaid({ state: 'loading', count: 0 });
      else save();
    },
  };
}
