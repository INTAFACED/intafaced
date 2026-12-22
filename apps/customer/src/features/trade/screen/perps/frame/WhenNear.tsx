import { Suspense, useState } from 'react';
import { useAppProduct } from '@intafaced/ui/product';
import { useWhenNear } from '../../../../../shared/when-near';
import { perpsCopy } from '../copy';

export function ChartComing() {
  const { t } = perpsCopy.useCopy();
  return (
    <section className="pd-panel" data-type="chart" aria-busy="true">
      <div className="pd-later">
        <p className="lt-quiet">{t('Panel loading')}</p>
      </div>
    </section>
  );
}

export function WhenNear({ always, tall = false, children }: { always: boolean; tall?: boolean; children: React.ReactNode }) {
  const { t } = perpsCopy.useCopy();
  const stacked = useAppProduct() === 'phone';
  const [drawn, setDrawn] = useState(!stacked);
  if (!stacked && !drawn) setDrawn(true);
  const [place, setPlace] = useState<HTMLDivElement | null>(null);
  const waiting = !always && !drawn;
  useWhenNear(place, waiting, () => setDrawn(true));
  const later = (
    <div ref={setPlace} className="pd-later" data-tall={tall || undefined} aria-busy="true">
      {stacked ? null : (
        <p className="lt-quiet" role="status">
          {t('Panel loading')}
        </p>
      )}
    </div>
  );
  return waiting ? later : <Suspense fallback={later}>{children}</Suspense>;
}
