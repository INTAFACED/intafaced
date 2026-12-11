import { createContext, useContext, useState } from 'react';
import { Amount, Button } from '@intafaced/ui/lit';
import { layoutCopy } from './home-layout/copy';
import type { Payment } from './schemas';
import { useExactMoneyScope } from './ui/ExactMoneyScope';
import { formatMoney, isRounded } from './ui/format';

export const ExactMoneyContext = createContext(false);
export function portalAmount(value: string, asset: string): string {
  return formatMoney(value, asset);
}
export function MoneyDisplay({
  value,
  asset,
  className,
  sensitive = false,
  unit,
  unitClassName = 'pp-unit',
  testId,
}: {
  value: string;
  asset: string;
  className?: string;
  sensitive?: boolean;
  unit?: string;
  unitClassName?: string;
  testId?: string;
}) {
  const canShowExact = useContext(ExactMoneyContext);
  const inReview = useExactMoneyScope();
  const [exact, setExact] = useState(false);
  const { t } = layoutCopy.useCopy();
  const compact = portalAmount(value, asset);
  const full = formatMoney(value, asset, { exact: true });
  const unitText = unit ? (
    <span className={unitClassName} lang="zxx">
      {unit}
    </span>
  ) : null;
  if (inReview)
    return (
      <>
        <Amount data-testid={testId} className={className} value={full} sensitive={sensitive} />
        {unitText && <> {unitText}</>}
        {isRounded(value, asset) && <span className="pp-exact-tag"> ({t('exactTag')})</span>}
      </>
    );
  const hasExtraPrecision = isRounded(value, asset);
  return (
    <span className="plo-money-exact">
      <Amount data-testid={testId} className={className} value={exact && canShowExact ? full : compact} sensitive={sensitive} />
      {unitText}
      {canShowExact && hasExtraPrecision && (
        <Button tone="quiet" aria-pressed={exact} onClick={() => setExact(!exact)}>
          {t(exact ? 'hideExact' : 'showExact')}
        </Button>
      )}
    </span>
  );
}
export function paymentLabel(payment: Pick<Payment, 'id' | 'customerRef' | 'description'>): string {
  return (
    payment.customerRef?.trim() ||
    payment.description?.trim() ||
    layoutCopy.t('paymentReference', { id: payment.id.split('-')[0]!.slice(0, 8) })
  );
}
