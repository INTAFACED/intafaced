import { fmtAmount, fmtPct, UNKNOWN } from '../../../../data';
import { formatAmount, parseAmount } from '../../../../shared/money';
import { perpsChartCopy } from './chart-copy';
import { Balance } from './wings/parts';

interface Level {
  price: string;
  amount: string;
}

export function BookBalance({ bids, asks, spread }: { bids: readonly Level[]; asks: readonly Level[]; spread: string | null }) {
  const { t } = perpsChartCopy.useCopy();
  const sum = (side: readonly Level[]) => side.reduce((total, level) => total + parseAmount(level.amount), 0n);
  const [bid, ask] = [sum(bids), sum(asks)];
  if (bid + ask === 0n) return null;
  const share = (side: bigint) => fmtPct(formatAmount((side * parseAmount('1')) / (bid + ask)), { places: 0, signed: false });
  return (
    <div className="pdc-balance" data-testid="perps-book-balance">
      <p>
        <span>{t('Bids share', { share: share(bid) })}</span>
        <span>{t('Asks share', { share: share(ask) })}</span>
      </p>
      <Balance long={bid} short={ask} />
      <dl>
        <div>
          <dt>{t('Within levels', { count: Math.max(bids.length, asks.length) })}</dt>
          <dd className="lt-num">{fmtAmount(formatAmount(bid + ask), { places: 2, compact: true })}</dd>
        </div>
        <div>
          <dt>{t('Spread')}</dt>
          <dd className="lt-num">{spread ?? UNKNOWN}</dd>
        </div>
      </dl>
    </div>
  );
}
