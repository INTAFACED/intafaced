import { defineCopy } from './i18n';
import { newYorkTime } from './time';

const sinceCloseCopy = defineCopy('customer.since-close', {
  From: 'vs {close}',
  'From in full': 'Change since New York’s last close, {close} New York time',
});

/** What a US stock's change counts from, as "vs Tue 16:00", and in full. Null where the change is over 24 hours. */
export function useSinceClose(): (at: string | null | undefined) => { short: string; full: string } | null {
  const { t } = sinceCloseCopy.useCopy();
  return (at) => {
    if (!at) return null;
    const close = newYorkTime(at);
    return { short: t('From', { close }), full: t('From in full', { close }) };
  };
}
