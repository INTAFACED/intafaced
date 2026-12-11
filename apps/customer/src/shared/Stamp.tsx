import { dateTimeFormatter } from '@intafaced/i18n/display';
import { usePreferences } from './preferences';
import { stamp } from './time';

const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A stored time as the viewer reads it: "14 Oct, 19:29" in their zone (`stamp`), or "14 Oct 2026" for a calendar day.
 * The `<time dateTime>` keeps the service's exact value; an unreadable one shows "—", never the raw text.
 */
export function Stamp({ at, className, title }: { at: string; className?: string; title?: string }) {
  const { timeZone } = usePreferences();
  const text = DAY_ONLY.test(at)
    ? Number.isNaN(Date.parse(at))
      ? '—'
      : dateTimeFormatter({ day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }, 'en-GB').format(Date.parse(at))
    : stamp(at, timeZone);
  return (
    <time className={className} dateTime={at} title={title}>
      {text}
    </time>
  );
}
