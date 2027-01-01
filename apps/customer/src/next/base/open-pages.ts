/** The two pages that stand outside the app, and how Search leads to them from every room. They open beside it, so a half-written order stays where it is. */
import type { Place } from './command/rows.ts';

export const STATUS = '/status';
export const SECURITY = '/security';
const opens = (at: string) => () => void window.open(at, '_blank', 'noopener');

export const OPEN_PLACES: readonly Place[] = [
  {
    id: 'status',
    title: 'Is everything working?',
    also: 'status down broken outage trouble server maintenance is it down not working',
    kind: 'help',
    go: opens(STATUS),
  },
  {
    id: 'security-page',
    title: 'What protects my money',
    also: 'security page safety is it safe how safe protects my data who can take my money',
    kind: 'help',
    go: opens(SECURITY),
  },
];
