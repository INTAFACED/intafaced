import { Suspense, useState } from 'react';
import { useMediaQuery } from '../../../../../shared/outside';
import { useWhenNear } from '../../../../../shared/when-near';
import { WIDE } from './frame-fit';

export function WhenNear({ always, tall = false, children }: { always: boolean; tall?: boolean; children: React.ReactNode }) {
  const stacked = !useMediaQuery(WIDE);
  const [drawn, setDrawn] = useState(!stacked);
  if (!stacked && !drawn) setDrawn(true);
  const [place, setPlace] = useState<HTMLDivElement | null>(null);
  const waiting = !always && !drawn;
  useWhenNear(place, waiting, () => setDrawn(true));
  const later = <div ref={setPlace} className="pd-later" data-tall={tall || undefined} aria-busy="true" />;
  return waiting ? later : <Suspense fallback={later}>{children}</Suspense>;
}
