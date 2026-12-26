/** Exact amounts: text outside, whole numbers of 10^-18 inside, never a float. */
import { formatAmount, parseAmount } from '@intafaced/money-math';

export const D = { of: (text) => parseAmount(String(text)), say: formatAmount };
