import { mc } from './copy';

type Words = ReturnType<typeof mc.useCopy>['t'];
const RAILS = { 'crypto-native': 'railCrypto', 'card-sandbox': 'railCard', 'bank-payout': 'railBank' } as const;

export const railWords = (t: Words, railId: string): string => (railId in RAILS ? t(RAILS[railId as keyof typeof RAILS]) : t('railOther'));

export function describeDestination(t: Words, kind: string, masked: string, railId: string): string {
  const what = kind === 'crypto' ? t('destWallet') : kind === 'bank' ? t('destBank') : t('destOther');
  return railId ? t('destLine', { what, masked, rail: railWords(t, railId) }) : t('destLineBare', { what, masked });
}

export function maskedLike(kind: string, ref: string): string {
  const compact = ref.trim().replace(/\s+/g, '');
  const address = kind.trim().toLowerCase() === 'crypto' || /^0x[0-9a-fA-F]{40}$/.test(compact);
  if (address) return compact.length < 20 ? '••••' : `${compact.slice(0, 6)}…${compact.slice(-4)}`.toLowerCase();
  return compact.length < 9 ? '••••' : `••••${compact.slice(-4)}`;
}

export function sameMasked(kind: string, ref: string, masked: string): boolean {
  const mine = maskedLike(kind, ref);
  const crypto = mine.includes('…') || kind.trim().toLowerCase() === 'crypto';
  return crypto ? mine === masked.toLowerCase() : mine === masked;
}

export const isDefaultDestination = (d: { defaultFlag?: string }) => d.defaultFlag === 'default';
