import { fmtPrice } from '../../../../data/format';
import { signedText } from './signed';

export const signedMoney = (value: string | null): string => signedText(fmtPrice(value, '0.01'));
