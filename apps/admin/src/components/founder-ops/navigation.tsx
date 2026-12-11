'use client';
import { useState } from 'react';
import { useHydrated, useInterval } from '@/lib/hooks/use-outside';
import { useRouter } from 'next/navigation';
export function LiveRefresh({ readAt }: { readAt: string }) {
  const router = useRouter();
  const [paused, setPaused] = useState(false);
  const ready = useHydrated();
  useInterval(() => router.refresh(), paused ? null : 15000);
  return (
    <div className="mp-asof" role="status">
      <span>
        Snapshot checked at <time dateTime={readAt}>{readAt}</time>. {paused ? 'Refresh paused.' : 'Refresh every 15 seconds.'} Event feed
        lag: unavailable.
      </span>
      <button
        type="button"
        className="mp-btn"
        disabled={!ready}
        title={ready ? undefined : 'Refresh controls are connecting.'}
        aria-pressed={paused}
        onClick={() => setPaused((p) => !p)}
      >
        {paused ? 'Resume refresh' : 'Pause refresh'}
      </button>
    </div>
  );
}
