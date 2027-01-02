import { useEffect, useRef } from 'react';
import { NOT_YET } from '../../base/known.ts';
import { useLive } from '../../base/use-live.ts';
import type { Plug } from '../../plug.ts';
import type { GetPaidPart } from '../../plug/rooms/get-paid.ts';

/** What they gave back before its sale was final leaves from here, whatever page is open and however long ago they signed it. It draws nothing. */
export default function LeavesAnywhere({ plug }: { plug: Pick<Plug, 'backsWait' | 'more'> }): null {
  const now = useLive(plug.backsWait ?? NOT_YET),
    { more } = plug,
    asked = useRef(new Set<string>());
  useEffect(() => {
    if (!('value' in now) || !more) return;
    // Once for a sale that waits and once more when it is final. After that a no of their wallet stays a no, until the app is opened again.
    const fresh = now.value.filter((one) => !asked.current.has(one.back + one.final));
    if (fresh.length === 0) return;
    void more.part('get-paid').then(
      (room) => {
        for (const one of fresh) {
          const key = one.back + one.final;
          if (asked.current.has(key)) continue;
          asked.current.add(key);
          (room as GetPaidPart).follow?.(one.code);
        }
      },
      // Its file isn't here: the next reading tries again.
      () => undefined,
    );
  }, [now, more]);
  return null;
}
