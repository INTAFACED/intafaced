import type { OperatorAccess, StaffArea } from '@/lib/operator-access';

export const CUSTOMER_TABS = ['money', 'trade', 'pay', 'cards', 'documents', 'tickets', 'developer'] as const;
export type CustomerTab = (typeof CUSTOMER_TABS)[number];

export const TAB_LABELS: Readonly<Record<CustomerTab, string>> = {
  money: 'Money',
  trade: 'Trade',
  pay: 'Pay',
  cards: 'Cards',
  documents: 'Documents',
  tickets: 'Tickets',
  developer: 'Developer API',
};

export const TAB_STAFF_AREA = {
  money: 'payments',
  trade: 'trading',
  pay: 'payments',
  cards: 'cards',
  documents: 'documents',
  tickets: 'accounts',
  developer: 'accounts',
} as const satisfies Readonly<Record<CustomerTab, StaffArea>>;

export const RECORD_PERMISSION_DENIED = 'ops.customer_record_permission_denied';

export function mayReadTab(access: OperatorAccess, tab: CustomerTab): boolean {
  return access.kind === 'founder' || access.readAreas.includes(TAB_STAFF_AREA[tab]);
}

export const RECORD_SOURCE_UNWIRED = 'ops.customer_record_source_unwired';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function customerId(raw: string): string | null {
  return UUID.test(raw) ? raw.toLowerCase() : null;
}

export const REQUEST_ID_MAX = 128;

export function requestIdQuery(raw: string | string[] | undefined): string | undefined {
  const value = typeof raw === 'string' ? raw.trim() : '';
  return value.length > 0 && value.length <= REQUEST_ID_MAX ? value : undefined;
}

export function customerTab(raw: string | string[] | undefined): CustomerTab | null {
  if (raw === undefined) return 'money';
  return typeof raw === 'string' && (CUSTOMER_TABS as readonly string[]).includes(raw) ? (raw as CustomerTab) : null;
}

export const RISK_CARD = {
  title: 'No risk level',
  reason:
    'No risk ruleset exists: no service holds risk rulesets or a risk scale (OPS-rules-monitoring-02), so no account can be scored. When one is published, this card shows the level and the rules behind it.',
} as const;

export const INDICATOR_STRIP = {
  title: 'Not set',
  reason:
    'No account indicators are configured: identity has no indicator configuration and no per-account metrics read (identity.accounts.metrics), so this strip has nothing to measure. When indicators are configured, each one shows here with its value.',
  code: 'compliance.indicators_unset',
} as const;
