import { t as copyText } from './copy';
import { currentPreferences } from '../../shared/preferences';
import { stamp } from '../../shared/time';
import { displayAmount } from '../../shared/money';

export const amount = (value: string | null | undefined, asset: string) =>
  value == null ? copyText('components.unavailable') : `${displayAmount(value)} ${asset}`;
export function date(value: string | null, seconds = false) {
  if (!value) return copyText('components.none');
  if (!Number.isFinite(Date.parse(value))) return copyText('components.date.unavailable');
  return stamp(value, currentPreferences().timeZone, Date.now(), seconds);
}
