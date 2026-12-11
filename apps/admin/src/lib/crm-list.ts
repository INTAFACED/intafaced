import type { CrmContact, CrmOpportunity } from '@intafaced/contracts';

export type CrmSortKey = 'received' | 'due' | 'amount' | 'name';
type CrmSortDirection = 'asc' | 'desc';
export type CrmSort = { key: CrmSortKey; direction: CrmSortDirection };

export const DEFAULT_CRM_SORT: CrmSort = { key: 'received', direction: 'desc' };
const FIRST_DIRECTION: Record<CrmSortKey, CrmSortDirection> = { received: 'desc', due: 'asc', amount: 'desc', name: 'asc' };

export function nextSort(current: CrmSort, key: CrmSortKey): CrmSort {
  if (current.key !== key) return { key, direction: FIRST_DIRECTION[key] };
  return { key, direction: current.direction === 'asc' ? 'desc' : 'asc' };
}

export function ariaSort(current: CrmSort, key: CrmSortKey): 'ascending' | 'descending' | 'none' {
  if (current.key !== key) return 'none';
  return current.direction === 'asc' ? 'ascending' : 'descending';
}

export const SORT_PRESETS: Array<{ value: string; label: string; sort: CrmSort }> = [
  { value: 'received:desc', label: 'Newest first', sort: { key: 'received', direction: 'desc' } },
  { value: 'received:asc', label: 'Oldest first', sort: { key: 'received', direction: 'asc' } },
  { value: 'due:asc', label: 'Due soonest', sort: { key: 'due', direction: 'asc' } },
  { value: 'amount:desc', label: 'Amount, high to low', sort: { key: 'amount', direction: 'desc' } },
  { value: 'amount:asc', label: 'Amount, low to high', sort: { key: 'amount', direction: 'asc' } },
  { value: 'name:asc', label: 'Name, A to Z', sort: { key: 'name', direction: 'asc' } },
];
export const sortValue = (sort: CrmSort) => `${sort.key}:${sort.direction}`;

export function indicativeAmountOf(item: CrmOpportunity): { amount: string; currency: string } | null {
  if (item.audience !== 'investor' || item.indicativeContribution.status !== 'stated') return null;
  return { amount: item.indicativeContribution.amount, currency: item.indicativeContribution.currency };
}

function grouped(value: string): string {
  const [whole = '0', fraction] = value.split('.');
  const digits = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fraction === undefined ? digits : `${digits}.${fraction}`;
}

const STATED_FRACTION_DIGITS = 18;

export function formatIndicativeAmount(value: { amount: string; currency: string } | null): string {
  if (!value) return '—';
  try {
    return new Intl.NumberFormat('en-GB', {
      style: 'currency',
      currency: value.currency,
      minimumFractionDigits: 0,
      maximumFractionDigits: STATED_FRACTION_DIGITS,
    }).format(value.amount as never);
  } catch {
    return `${grouped(value.amount)} ${value.currency}`;
  }
}

const AMOUNT_CELL_MAX_CHARS = 11;

export function amountCell(value: { amount: string; currency: string } | null): { text: string; full: string; compact: boolean } {
  const full = formatIndicativeAmount(value);
  if (!value || full.length <= AMOUNT_CELL_MAX_CHARS) return { text: full, full: value ? full : '', compact: false };
  try {
    const text = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: value.currency,
      notation: 'compact',
      // External: Explicit 0: older ICU (Node 20, CI) otherwise keeps a currency's own minimum digits and prints "€125.0M".
      minimumFractionDigits: 0,
      maximumFractionDigits: 1,
    }).format(value.amount as never);
    return { text, full, compact: true };
  } catch {
    return { text: full, full, compact: false };
  }
}

export function compareDecimal(a: string, b: string): number {
  const [wholeA = '0', fractionA = ''] = a.split('.');
  const [wholeB = '0', fractionB = ''] = b.split('.');
  if (wholeA.length !== wholeB.length) return wholeA.length < wholeB.length ? -1 : 1;
  if (wholeA !== wholeB) return wholeA < wholeB ? -1 : 1;
  const width = Math.max(fractionA.length, fractionB.length);
  const left = fractionA.padEnd(width, '0');
  const right = fractionB.padEnd(width, '0');
  return left === right ? 0 : left < right ? -1 : 1;
}

export function hasMixedCurrencies(items: readonly CrmOpportunity[]): boolean {
  const currencies = new Set<string>();
  for (const item of items) {
    const stated = indicativeAmountOf(item);
    if (stated) currencies.add(stated.currency);
  }
  return currencies.size > 1;
}
export const MIXED_CURRENCY_NOTE = 'Amounts in different currencies are not converted.';

function timeOf(value: string | undefined): number | null {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : time;
}

export function sortEnquiries(
  items: CrmOpportunity[],
  contacts: ReadonlyMap<string, Pick<CrmContact, 'name'>>,
  sort: CrmSort,
): CrmOpportunity[] {
  const sign = sort.direction === 'asc' ? 1 : -1;
  const order = new Map(items.map((item, index) => [item.id, index]));
  const compare = (a: CrmOpportunity, b: CrmOpportunity): number => {
    let missingA = false;
    let missingB = false;
    let result = 0;
    let group = 0;
    if (sort.key === 'received') {
      const left = timeOf(a.createdAt);
      const right = timeOf(b.createdAt);
      missingA = left === null;
      missingB = right === null;
      if (left !== null && right !== null) result = left - right;
    } else if (sort.key === 'name') {
      result = (contacts.get(a.contactId)?.name ?? '').localeCompare(contacts.get(b.contactId)?.name ?? '', 'en-GB', {
        sensitivity: 'base',
      });
    } else if (sort.key === 'due') {
      const left = timeOf(a.nextAction?.dueAt);
      const right = timeOf(b.nextAction?.dueAt);
      missingA = left === null;
      missingB = right === null;
      if (left !== null && right !== null) result = left - right;
    } else {
      const left = indicativeAmountOf(a);
      const right = indicativeAmountOf(b);
      missingA = !left;
      missingB = !right;
      if (left && right) {
        group = left.currency < right.currency ? -1 : left.currency > right.currency ? 1 : 0;
        result = compareDecimal(left.amount, right.amount);
      }
    }
    if (missingA !== missingB) return missingA ? 1 : -1;
    if (group !== 0) return group;
    if (result !== 0) return Math.sign(result) * sign;
    return (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0);
  };
  return [...items].sort(compare);
}
