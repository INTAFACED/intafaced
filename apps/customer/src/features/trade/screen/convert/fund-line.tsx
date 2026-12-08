import { Button } from '@intafaced/ui/lit';
import { parseAmount } from '../../../../shared/money';
import { venueConvertCopy } from './venue-convert-copy';

export function needsFunding(free: string | null, cashLeg: boolean): boolean {
  if (cashLeg || free === null) return false;
  try {
    return parseAmount(free) === 0n;
  } catch {
    return false;
  }
}

export function FundLine({ asset, onDeposit }: { asset: string; onDeposit: () => void }) {
  const { t } = venueConvertCopy.useCopy();
  return (
    <div className="lt-callout" role="note" data-testid="cvt-fund" data-asset={asset}>
      <p>{t('Fund body', { asset })}</p>
      <Button tone="primary" onClick={onDeposit}>
        {t('Deposit asset', { asset })}
      </Button>
    </div>
  );
}
