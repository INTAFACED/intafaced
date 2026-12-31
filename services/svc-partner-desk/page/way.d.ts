import type { DeskView } from '@intafaced/partner-desk-contract';

export function notTraded(closedDays: number, group: Pick<DeskView['group'], 'feeSigned' | 'trading'>): string;
