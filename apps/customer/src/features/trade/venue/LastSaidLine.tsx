import { useNow } from '../../../shared/outside';
import { relativeTimeFormatter, displayLocale } from '@intafaced/i18n/display';
import { useFreshAsOf } from './shared-read';
import { useEventTime } from './venue-words';
import { venueCopy } from './venue-copy';

const AGE_TICK_MS = 5_000;
const MINUTE_S = 60;
const HOUR_S = 3_600;

function ageWords(iso: string, now: number): string {
  const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  const words = relativeTimeFormatter({ style: 'short', numeric: 'always' }, displayLocale());
  if (seconds < MINUTE_S) return words.format(-seconds, 'second');
  if (seconds < HOUR_S) return words.format(-Math.floor(seconds / MINUTE_S), 'minute');
  return words.format(-Math.floor(seconds / HOUR_S), 'hour');
}

export function LastSaidLine({ of }: { of: { asOf: string } | null }) {
  const { t } = venueCopy.useCopy();
  const time = useEventTime();
  const now = useNow(AGE_TICK_MS);
  const at = useFreshAsOf(of);
  if (!at) return null;
  return (
    <p className="lt-quiet venue-last-said" data-testid="venue-last-said" data-as-of={at}>
      {t('Last said', { time: time(at), age: ageWords(at, now) })}
    </p>
  );
}
