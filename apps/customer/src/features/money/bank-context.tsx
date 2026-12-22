import { usePreferences } from '../../shared/preferences';
import { stamp } from '../../shared/time';
import { Text } from './copy';

export function ReportedTime({ value }: { value: string }) {
  const { timeZone } = usePreferences();
  return Number.isFinite(Date.parse(value)) ? (
    <time dateTime={value} lang="en-GB" dir="auto">
      {stamp(value, timeZone)}
    </time>
  ) : (
    <Text k="components.date.unavailable" />
  );
}
