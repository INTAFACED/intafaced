export const HIDDEN_MASK = '••••••';

export type RefusalVariant = 'parked' | 'refused' | 'unreachable' | 'account-hold' | 'platform-pause';
export interface Refusal {
  variant: RefusalVariant;
  title: string;
  body: string;
  reference?: string;
  action?: { label: string; href: string; onPress?: () => void };
}

export const NOT_CONNECTED_CODES = [
  'rail.bank',
  'rail.card',
  'rail.crypto',
  'vendor.kyc',
  'vendor.aml',
  'feed.market',
  'chain.go',
  'hardware',
  'licence',
  'owner.decision',
  'audit.external',
  'vendor.sms',
  'vendor.email',
  'vendor.tax',
  'vendor.travelrule',
  'vendor.cloud',
  'vendor.accounting',
  'feed.news',
  'idp.social',
  'vendor.push',
] as const;
export type NotConnectedCode = (typeof NOT_CONNECTED_CODES)[number];
