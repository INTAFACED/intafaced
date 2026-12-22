import { Suspense, type ReactNode } from 'react';
import { useAppProduct } from '@intafaced/ui/product';
import { perpsCopy } from '../perps/copy';
import { venueCopy } from '../../venue/venue-copy';
import { positionCopy } from './position-copy';
import { futuresVenueCopy } from './venue-copy';

export const ROWS_COMING = 3;

export function OwnWait({ children, reading = null }: { children: ReactNode; reading?: ReactNode }) {
  return useAppProduct() === 'desktop' ? <Suspense fallback={reading}>{children}</Suspense> : children;
}

export function ReadingRows({ of, venueName, quiet = false }: { of: 'positions' | 'orders'; venueName: string; quiet?: boolean }) {
  const { t } = futuresVenueCopy.useCopy();
  const desk = perpsCopy.useCopy().t;
  const desktop = useAppProduct() === 'desktop';
  return (
    <p className={quiet ? 'lt-sr' : 'lt-quiet'} role="status" data-testid={`venue-${of}-loading`}>
      {desktop
        ? desk(of === 'positions' ? 'Loading positions' : 'Loading orders')
        : t(of === 'positions' ? 'Positions loading' : 'Orders loading', { venue: venueName })}
    </p>
  );
}

function HeadsComing({ of }: { of: 'positions' | 'orders' }) {
  const { t } = futuresVenueCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const pos = positionCopy.useCopy().t;
  const words = of === 'orders' ? [v('Market'), v('Side'), v('Type')] : [v('Market'), v('Side')];
  const figures =
    of === 'orders'
      ? [v('Price'), v('Amount'), v('Filled')]
      : [t('Quantity column'), pos('Value column'), t('Average price'), t('Mark'), t('Position open result'), t('Liq compact')];
  const heads = [...words.map((label) => ({ label, align: 'start' })), ...figures.map((label) => ({ label, align: 'end' }))];
  return (
    <div className="lt-table-scroll">
      <table className="lt-table lt-table-dense">
        <thead>
          <tr>
            {heads.map(({ label, align }) => (
              <th key={label} scope="col" data-align={align}>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody aria-hidden="true">
          {Array.from({ length: ROWS_COMING }, (_, n) => (
            <tr key={n} data-coming="">
              {heads.map(({ label, align }) => (
                <td key={label} data-align={align}>
                  <span className="lt-coming" />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function TableComing({ of, titled = false, venueName }: { of: 'positions' | 'orders'; titled?: boolean; venueName: string }) {
  const { t } = futuresVenueCopy.useCopy();
  const inHead = useAppProduct() === 'desktop';
  return (
    <section className="lt-panel pd-blotter" aria-busy="true">
      {titled && !inHead ? (
        <h2 className="widget-title" data-panel-title="">
          {t('Positions')}
        </h2>
      ) : null}
      <ReadingRows of={of} venueName={venueName} quiet={inHead} />
      {inHead ? <HeadsComing of={of} /> : null}
    </section>
  );
}
