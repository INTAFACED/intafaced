import { Suspense, useState } from 'react';
import { useAppProduct } from '@intafaced/ui/app/product';
import { useWhenNear } from '../../../../../shared/when-near';

export function WhenNear({ always, tall = false, children }: { always: boolean; tall?: boolean; children: React.ReactNode }) {
  const stacked = useAppProduct() === 'phone';
  const [drawn, setDrawn] = useState(!stacked);
  if (!stacked && !drawn) setDrawn(true);
  const [place, setPlace] = useState<HTMLDivElement | null>(null);
  const waiting = !always && !drawn;
  useWhenNear(place, waiting, () => setDrawn(true));
  const later = <div ref={setPlace} className="pd-later" data-tall={tall || undefined} aria-busy="true" />;
  return waiting ? later : <Suspense fallback={later}>{children}</Suspense>;
}
