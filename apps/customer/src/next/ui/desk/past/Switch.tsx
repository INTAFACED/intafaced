/** One desk, two times: the desk of now, and the desk of the candle somebody pressed. Of the second one nothing is loaded before that press. */
import { Activity, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { MarketId, Plug } from '../../../plug.ts';
import { backToNow, pastAsked } from './now.ts';

type Parts = typeof import('./Past.tsx');
let came: Parts | null = null;

/** `draw`: the same desk on another plug. */
export function PastSwitch({
  plug,
  draw,
  children,
}: {
  plug: Plug;
  draw: (plug: Plug, market: MarketId) => ReactNode;
  children: ReactNode;
}) {
  const asked = useSyncExternalStore(pastAsked.watch, pastAsked.read, () => null),
    [parts, take] = useState<Parts | null>(() => came),
    wants = !!asked?.open && !!plug.longAgo;
  useEffect(() => {
    if (!wants || parts) return;
    let gone = false;
    import('./Past.tsx').then(
      (it) => void (gone || take(() => (came = it))),
      // Without its files the desk of now stays, and the next press asks for them again.
      () => void (gone || backToNow()),
    );
    return () => void (gone = true);
  }, [wants, parts]);
  const open = wants && parts !== null;
  return (
    <>
      {open && (
        <parts.Past key={`${asked.from.market} ${asked.from.at} ${asked.from.iv}`} real={plug} from={asked.from}>
          {draw}
        </parts.Past>
      )}
      <Activity mode={open ? 'hidden' : 'visible'}>{children}</Activity>
    </>
  );
}
