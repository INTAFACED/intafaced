import { t as copyText } from './copy';

const CATEGORY_KEYS = {
  account: 'support.category.account',
  trading: 'support.category.trading',
  deposit_withdraw: 'support.category.deposit_withdraw',
  phishing: 'support.category.phishing',
  fraud_report: 'support.category.fraud_report',
  other: 'support.category.other',
  complaint: 'support.category.complaint',
  bereavement: 'support.category.bereavement',
  scam: 'support.category.scam',
} as const;
export const categoryLabel = (value: string): string =>
  value in CATEGORY_KEYS ? copyText(CATEGORY_KEYS[value as keyof typeof CATEGORY_KEYS]) : value;

export function topicFromAddress(): 'phishing' | null {
  if (typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.search).get('topic') === 'phishing' ? 'phishing' : null;
}
