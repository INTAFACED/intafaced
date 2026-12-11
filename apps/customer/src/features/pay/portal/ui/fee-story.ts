import type { MerchantRecord, StarterFee } from '../schemas';
import { uiCopy } from './copy';

export const percentOfBps = (bps: number): string => `${Math.floor(bps / 100)}.${String(bps % 100).padStart(2, '0')}%`;

export function feeStory(merchant: Pick<MerchantRecord, 'feeBps' | 'starterFee'> | null | undefined): string {
  if (!merchant || merchant.feeBps === null || merchant.feeBps === undefined) return uiCopy.t('feeStoryNone');
  const pct = percentOfBps(merchant.feeBps);
  const test = merchant.starterFee?.source === 'local_test' && merchant.starterFee.bps === merchant.feeBps;
  return uiCopy.t(test ? 'feeStoryTest' : 'feeStory', { pct });
}

export const starterFeeStory = (starterFee: StarterFee | null): string | null =>
  starterFee ? feeStory({ feeBps: starterFee.bps, starterFee }) : null;

export const hasAccountFee = (merchant: Pick<MerchantRecord, 'feeBps'> | null | undefined): boolean =>
  merchant?.feeBps !== null && merchant?.feeBps !== undefined;
