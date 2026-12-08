import { KeyValue, Table, type Column } from '@intafaced/ui/lit/templates';
import { dec, fmtAmount } from '../rooms/ui';
import { optionsCopy } from './copy';
import { UNLIMITED, type Analysis, type PayoffRow } from './model';
import { PayoffChart } from './PayoffChart';
import { kvRows, useFigure } from './shared';

/** The result at expiry of analysed legs: its figures, its line and its table. A paper contract's figures say TEST. */
export function PayoffResult({ analysis, paper = false }: { analysis: Analysis; paper?: boolean }) {
  const { t } = optionsCopy.useCopy();
  const figure = useFigure();
  const money = (value: string) => figure(fmtAmount(value, { places: 6 }), paper);

  const payoffColumns: Column<PayoffRow>[] = [
    {
      key: 'spot',
      label: t('Price at expiry'),
      align: 'end',
      cell: (r) => money(r.spot),
    },
    {
      key: 'pnl',
      label: t('Result'),
      align: 'end',
      cell: (r) => {
        const v = dec(r.pnl)!;
        return (
          <span className={v > 0n ? 'text-up-text' : v < 0n ? 'text-down-text' : undefined}>{`${v > 0n ? '+' : ''}${money(r.pnl)}`}</span>
        );
      },
    },
    { key: 'word', label: t('Outcome'), cell: (r) => (dec(r.pnl)! > 0n ? t('Profit') : dec(r.pnl)! < 0n ? t('Loss') : t('Break-even')) },
  ];

  return (
    <section aria-label={t('Result at expiry')} className="lt-stack">
      <p className="lt-hint">{t('Not a quote')}</p>
      <KeyValue
        rows={kvRows([
          {
            label: t('Net price'),
            value:
              analysis.netPremium.kind === 'flat'
                ? t('Even')
                : `${analysis.netPremium.kind === 'debit' ? t('You pay') : t('You receive')} ${money(analysis.netPremium.amount)}`,
          },
          { label: t('Best result'), value: analysis.maxProfit === UNLIMITED ? t('Unlimited') : money(analysis.maxProfit) },
          { label: t('Worst result'), value: analysis.maxLoss === UNLIMITED ? t('Unlimited') : money(analysis.maxLoss) },
          { label: t('Break-even'), value: analysis.breakEvens.length ? analysis.breakEvens.map(money).join(', ') : t('None') },
        ])}
      />
      <PayoffChart
        rows={analysis.rows}
        label={t('Payoff chart label')}
        lowLabel={t('Price {value}', { value: money(analysis.rows[0]!.spot) })}
        highLabel={t('Price {value}', { value: money(analysis.rows[analysis.rows.length - 1]!.spot) })}
      />
      <Table caption={t('Result at expiry')} dense scroll columns={payoffColumns} rows={analysis.rows} rowKey={(r) => r.spot} />
      <p className="lt-hint">{t('Margin blocker')}</p>
    </section>
  );
}
