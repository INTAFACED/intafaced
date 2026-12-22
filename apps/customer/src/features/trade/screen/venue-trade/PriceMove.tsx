import { useState } from 'react';
import { Key } from '@intafaced/ui/app';
import { projectedAccount, scenario, type TicketView } from '../../../../shared/trace';
import { num } from '../../../../data/figures';
import { dec, roundScaled, str } from '../../../../data/decimal';
import { venueTradeCopy } from './copy';
import type { Trade } from './use-trade';
import { netOf, PAY } from './math';

export function PriceMove({ view, trade }: { view: TicketView; trade: Trade }) {
  const { t } = venueTradeCopy.useCopy();
  const [move, setMove] = useState(view.work.shock ?? -5);
  const q = trade.ready ? trade.quote : null;
  const buy = trade.tab === 'buy';
  const known = q?.fill.known && q.venueFee.known && (q.builderFee.kind === 'none' || q.builderFee.amount.known);
  const units = q && known && q.fill.known ? (buy ? netOf(q) : q.fill.amount) : null;
  const value = scenario(view.net, view.mark, units, buy ? 'buy' : 'sell', move);
  const cash = dec(trade.balances?.find((b) => b.asset === PAY)?.free);
  const change = q && known ? dec(buy ? q.maxCost : netOf(q)) : null;
  const after = cash === null || change === null ? null : str(buy ? roundScaled(cash - change, 2, 'down') : cash + change);
  const projection = projectedAccount(view, units, change === null ? null : str(change), buy);
  const tone = (amount: string | null) =>
    amount === null ? undefined : amount.startsWith('-') ? 'loss' : dec(amount) === 0n ? undefined : 'gain';
  const line = (label: string, now: string, then: string) => (
    <div className="trace-pair">
      <span>{label}</span>
      <bdi>{now}</bdi>
      <span>→</span>
      <bdi>{then}</bdi>
    </div>
  );
  return (
    <section className="trace-model" aria-label={t('Trade simulation')}>
      <div className="trace-pair">
        <strong>{t('Spot trade')}</strong>
        <span>{t('Before')}</span>
        <span />
        <span>{t('After')}</span>
      </div>
      {line(t(buy ? 'Cash floor' : 'Cash estimate'), num.cents(cash === null ? null : str(cash)), num.cents(after))}
      {line(t('Spot weight', { asset: trade.base }), num.share(projection.before), num.share(projection.after))}
      {line(t('Net exposure'), num.money(view.net), num.money(value.after))}
      {line(t(buy ? 'At max cost' : 'Marked value'), num.money(view.total), num.money(projection.total))}
      <div className="trace-stress">
        <div>
          <strong>{t('If asset moves', { asset: trade.base })}</strong>
          {[-5, -1, 1, 5].map((p) => (
            <Key
              key={p}
              variant="quiet"
              aria-pressed={p === move}
              onPress={() => {
                setMove(p);
                view.work.shock = p;
                view.remember();
              }}
            >
              {p > 0 ? '+' : ''}
              {p}%
            </Key>
          ))}
        </div>
        <div aria-live="polite">
          <span>{t('Price impact')}</span>
          <bdi data-trend={tone(value.now)}>{num.moneyChange(value.now)}</bdi> →{' '}
          <bdi data-trend={tone(value.projected)}>{num.moneyChange(value.projected)}</bdi>
        </div>
        <small>
          {value.projected === null
            ? t(view.net === null || view.mark === null ? 'Exposure unavailable' : 'Quote needed')
            : t('Linear change', { difference: num.moneyChange(value.difference) })}
        </small>
      </div>
    </section>
  );
}
