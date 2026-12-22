import { num } from '../data/figures';
import type { Decimal } from '../data/types';
import { defineCopy } from './i18n';

const offReferenceCopy = defineCopy(
  'customer.offReference',
  { off: '{percent} from the index price' },
  { es: { off: '{percent} respecto al precio índice' }, fr: { off: '{percent} par rapport au prix de l’indice' } },
);

/** Beside a price that stands more than 1% from the venue's own reference (`offReference` in data/venue-market-states.ts). */
export function OffReference({ off }: { off: Decimal | null | undefined }) {
  const { t } = offReferenceCopy.useCopy();
  return off ? (
    <small data-testid="price-off-reference" className="app-label app-t2">
      {t('off', { percent: num.percent(off) })}
    </small>
  ) : null;
}
