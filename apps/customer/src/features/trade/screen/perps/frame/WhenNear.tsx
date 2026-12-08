import { Suspense, useState } from 'react';
import { useMediaQuery } from '../../../../../shared/outside';
import { useWhenNear } from '../../../../../shared/when-near';
import { WIDE } from './frame-fit';

/**
 * On a stacked desk (a phone, a narrow window) a panel's body is drawn once it comes within a screen of view, or when the
 * page is next idle, and is never undrawn; until then it holds its place at a panel's height. `always` draws it at once
 * (the order ticket, which every key that brings it up fills, and the risk totals with the flatten hold). On a computer
 * every panel is drawn at once. A body part whose code loads on first draw (React.lazy) holds the same place until it
 * arrives.
 */
export function WhenNear({ always, tall = false, children }: { always: boolean; tall?: boolean; children: React.ReactNode }) {
  const stacked = !useMediaQuery(WIDE);
  const [drawn, setDrawn] = useState(!stacked);
  if (!stacked && !drawn) setDrawn(true);
  const [place, setPlace] = useState<HTMLDivElement | null>(null);
  const waiting = !always && !drawn;
  useWhenNear(place, waiting, () => setDrawn(true));
  // A part of the body whose code loads when it is first drawn holds the same place until it arrives.
  const later = <div ref={setPlace} className="pd-later" data-tall={tall || undefined} aria-busy="true" />;
  return waiting ? later : <Suspense fallback={later}>{children}</Suspense>;
}
