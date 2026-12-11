import { dateTimeFormatter } from '@intafaced/i18n/display';
import { usePreferences } from './preferences';
import { stamp } from './time';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A stored time as the person reads it: "14 Oct, 19:29" in their zone (stamp), a bare day as "14 Oct 2026". The raw value
 *  stays on the caller's <time dateTime>; no time, nothing drawn. */
export function Stamp({ at }: { at: string | number | null | undefined }) {
  const { timeZone } = usePreferences();
  if (at === null || at === undefined || at === '') return null;
  const iso = typeof at === 'number' ? new Date(at).toISOString() : at;
  if (!DAY.test(iso)) return <>{stamp(iso, timeZone)}</>;
  const day = Date.parse(`${iso}T00:00:00Z`);
  return (
    <>
      {Number.isNaN(day)
        ? '—'
        : dateTimeFormatter({ day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }, 'en-GB').format(day)}
    </>
  );
}
