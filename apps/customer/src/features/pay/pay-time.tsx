import { usePreferences, type Preferences } from '../../shared/preferences';
import { payCopy } from './copy';
import { stamp } from '../../shared/time';

export function payTimeText(
  value: string,
  _locale: string,
  now: number = Date.now(),
  zone: Preferences['timeZone'] = 'device',
): string | null {
  const at = Date.parse(value);
  if (!/^\d{4}-\d{2}-\d{2}T/.test(value) || !Number.isFinite(at)) return null;
  return stamp(at, zone, now);
}

export function PayTime({ value }: { value: string }) {
  const { requestedLocale } = payCopy.useCopy();
  const { timeZone } = usePreferences();
  const text = payTimeText(value, requestedLocale, Date.now(), timeZone);
  if (text === null) return <span lang="zxx">{value}</span>;
  return (
    <time dateTime={value} title={value} lang={requestedLocale}>
      {text}
    </time>
  );
}
