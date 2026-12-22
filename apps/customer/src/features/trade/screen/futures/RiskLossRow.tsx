import type { ReactNode } from 'react';
import { useAppProduct } from '@intafaced/ui/product';
import { displayAmount } from '../../../../shared/money';
import { centsMoney, signedMoney, typedMoney } from './loss-words';
import { lossInCents } from './risk-strip';
import { ticketEntryCopy } from './ticket-entry-copy';
import { futuresVenueCopy } from './venue-copy';

export interface RiskPlan {
  readonly risk: string;
  readonly stop: string;
  readonly loss: string;
  readonly estimate: string | null;
}

export function RiskLossRow({ plan, quote, children }: { plan: RiskPlan; quote: string; children?: ReactNode }) {
  const { t } = futuresVenueCopy.useCopy();
  const e = ticketEntryCopy.useCopy().t;
  const desktop = useAppProduct() === 'desktop';
  const most = lossInCents(plan.loss, plan.risk);
  if (!desktop)
    return (
      <div>
        <dt>{t('Loss at stop')}</dt>
        <dd className="lt-num" data-line="risk-loss" data-loss={plan.loss}>
          {t('Loss at stop value', {
            loss: displayAmount(most),
            risk: displayAmount(plan.risk),
            stop: displayAmount(plan.stop),
            asset: quote,
          })}
          {children}
        </dd>
      </div>
    );
  return (
    <div>
      <dt>{e('Loss at stop')}</dt>
      <dd className="lt-num">
        {plan.estimate === null ? null : (
          <>
            <span data-line="risk-estimate" data-loss={plan.estimate}>
              {signedMoney(plan.estimate, quote)}
            </span>{' '}
          </>
        )}
        <span data-line="risk-loss" data-loss={plan.loss}>
          {e('Loss at stop value', { most: e('At most', { amount: centsMoney(most, quote) }), risk: typedMoney(plan.risk, quote) })}
        </span>
        {children}
      </dd>
    </div>
  );
}
