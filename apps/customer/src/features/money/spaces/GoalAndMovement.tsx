import { Meter } from '@intafaced/ui/lit/templates';
import { currentPreferences } from '../../../shared/preferences';
import { displayAmount } from '../../../shared/money';
import { goalChartCopy } from '../goal-chart-copy';
import { goalShare } from '../goal-progress';

/** A bar for a space that has a saving target: "0 of 0.01 BTC". Skipped when balances are hidden or there is no usable target. */
export function GoalProgress({ balance, target, assetId }: { balance: string; target: string | null; assetId: string }) {
  const { t, languageFor } = goalChartCopy.useCopy();
  const share = goalShare(balance, target);
  if (!share || target === null || currentPreferences().hideBalances) return null;
  const text = t('goalProgress', { current: displayAmount(balance), target: displayAmount(target), asset: assetId });
  return (
    <div className="lt-stack" lang={languageFor('goalLabel')}>
      <Meter label={t('goalLabel')} value={Math.floor(share.basisPoints / 100)} text={text} />
      <p className="lt-hint lt-mono">
        {text}
        {share.reached ? ` · ${t('goalReached')}` : ''}
      </p>
    </div>
  );
}
