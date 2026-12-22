import { Suspense, type ReactNode } from 'react';
import { useAppProduct } from '@intafaced/ui/product';
import { useSummit } from '../summit/summit-context';
import { futuresVenueCopy } from './venue-copy';

export function OwnWait({ children, reading = null }: { children: ReactNode; reading?: ReactNode }) {
  return useAppProduct() === 'desktop' ? <Suspense fallback={reading}>{children}</Suspense> : children;
}

export function ReadingRows({ of, venueName }: { of: 'positions' | 'orders'; venueName: string }) {
  const { t } = futuresVenueCopy.useCopy();
  return (
    <p className="lt-quiet" role="status" data-testid={`venue-${of}-loading`}>
      {t(of === 'positions' ? 'Positions loading' : 'Orders loading', { venue: venueName })}
    </p>
  );
}

export function TableComing({ of, titled = false, venueName }: { of: 'positions' | 'orders'; titled?: boolean; venueName: string }) {
  const { t } = futuresVenueCopy.useCopy();
  const summit = useSummit();
  return (
    <section className="lt-panel pd-blotter" aria-busy="true">
      {titled && !summit ? (
        <h2 className="widget-title" data-panel-title="">
          {t('Positions')}
        </h2>
      ) : null}
      <ReadingRows of={of} venueName={venueName} />
    </section>
  );
}
