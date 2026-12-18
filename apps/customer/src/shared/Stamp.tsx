import { usePreferences } from './preferences';
import { stamp } from './time';

export function Stamp({ at }: { at: string | number | null | undefined }) {
  const { timeZone } = usePreferences();
  if (at === null || at === undefined || at === '') return null;
  return <>{stamp(at, timeZone)}</>;
}
