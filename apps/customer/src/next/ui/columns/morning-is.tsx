import { useMemo, type JSX } from 'react';
import { Mine, shelfOf } from '../../base/command/mine.ts';
import type { Kept } from '../../base/command/morning.ts';
import type { Seen } from '../../base/command/rows.ts';
import { Head, Sign, useOpen, usePlug } from './kit.tsx';
import { MorningPage } from './morning.tsx';

/** A whole morning on one page, in a column of Home and in a sheet of the phone. The charts stay with the desk. */
export function MorningIs({ begin }: { begin: Kept }): JSX.Element {
  const plug = usePlug(),
    open = useOpen(),
    seen = useMemo(
      (): Seen => ({
        plug,
        host: { here: () => null, open: () => {} },
        mine: new Mine(shelfOf(plug), Date.now),
        here: null,
        volume: new Map(),
        now: Date.now,
        places: () => [],
        undo: () => null,
      }),
      [plug],
    );
  return (
    <>
      <Head face={<Sign of="line" />} name="Your morning" />
      <div className="body">
        <MorningPage
          seen={seen}
          begin={begin}
          write={({ draft, line, market }) => draft && open(`morning:${market}`, { k: 'sure', draft, ...(line ? { said: line } : {}) })}
          close={() => open('morning', { k: 'home' })}
        />
      </div>
    </>
  );
}
