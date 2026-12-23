import { practiceCopy } from '../../../shared/practice-copy';
import { useNow } from '../../../shared/use-now';
import { lastPriceText, type Away } from './prices-away';

/** Why nothing can be sent while real prices are away, with the age of the last one counting up. */
export function PricesAway({ away, id }: { away: Away | null; id?: string }) {
  return away === null ? null : <Said away={away} id={id} />;
}

function Said({ away, id }: { away: Away; id?: string | undefined }) {
  const { t } = practiceCopy.useCopy();
  const now = useNow(1_000);
  return (
    <p className="lt-note lt-note-bad" id={id} data-testid="prices-away">
      <span role="status">{t('away')}</span> <span className="lt-num">{lastPriceText(t, away, now)}</span> {t('awayOnly')}
    </p>
  );
}
