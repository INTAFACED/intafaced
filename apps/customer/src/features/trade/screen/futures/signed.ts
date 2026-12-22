import { appProductNow } from '@intafaced/ui/product';
import { fmtPrice, MINUS, PLUS } from '../../../../data/format';

export function signedText(text: string): string {
  const bare = text.replace(/^[-+−]/, '');
  if (!/[1-9]/.test(bare)) return bare;
  return `${/^[-−]/.test(text) ? MINUS : PLUS}${bare}`;
}

export const signedMoney = (value: string | null): string => signedText(fmtPrice(value, '0.01'));

export const onDesk = (signed: string, phone: string): string => (appProductNow() === 'desktop' ? signed : phone);
