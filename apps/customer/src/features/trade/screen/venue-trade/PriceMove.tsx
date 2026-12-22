import { useState } from 'react';
import { Key } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/ticket.css';
import { MOVES, projectedAccount, scenario, shiftOf, type Shift, type TicketView, type TradePreview } from '../../../../shared/trace';
import { useWhenSet } from '../../../../shared/outside';
import { num } from '../../../../data/figures';
import { dec, roundScaled, str } from '../../../../data/decimal';
import { venueTradeCopy, type TradeCopy } from './copy';
import type { Trade } from './use-trade';
import { netOf, PAY } from './math';

export const tone = (amount: string | null) => {
  const value = dec(amount);
  return value === null || value === 0n ? undefined : value < 0n ? 'loss' : 'gain';
};

export const moveWords = (move: number) => `${move > 0 ? '+' : move < 0 ? '−' : ''}${Math.abs(move)}%`;

export function shiftWords(shift: Shift | null, t: TradeCopy): string | null {
  if (shift === null) return null;
  switch (shift.kind) {
    case 'grows':
      return t(shift.of === 'loss' ? 'Shift grows loss' : 'Shift grows gain', { amount: num.money(shift.by) });
    case 'shrinks':
      return t(shift.of === 'loss' ? 'Shift shrinks loss' : 'Shift shrinks gain', { amount: num.money(shift.by) });
    case 'turns':
      return t(shift.to === 'loss' ? 'Shift turns loss' : 'Shift turns gain', { amount: num.money(shift.by) });
    case 'opens':
      return t(shift.to === 'loss' ? 'Shift opens loss' : 'Shift opens gain', { amount: num.money(shift.by) });
    case 'clears':
      return t('Shift clears');
    default:
      return t('Shift same');
  }
}

export function PriceMove({ view, trade }: { view: TicketView; trade: Trade }) {
  const { t } = venueTradeCopy.useCopy();
  const [own, setOwn] = useState(view.work.shock ?? -5);
  const move = view.shock ?? own;
  const choose = (next: number) => {
    setOwn(next);
    view.work.shock = next;
    view.remember();
    view.onShock?.(next);
  };
  const q = trade.ready ? trade.quote : null;
  const buy = trade.tab === 'buy';
  const known = q?.fill.known && q.venueFee.known && (q.builderFee.kind === 'none' || q.builderFee.amount.known);
  const units = q && known && q.fill.known ? (buy ? netOf(q) : q.fill.amount) : null;
  const value = scenario(view.net, view.mark, units, buy ? 'buy' : 'sell', move);
  const cash = dec(trade.balances?.find((b) => b.asset === PAY)?.free);
  const change = q && known ? dec(buy ? q.maxCost : netOf(q)) : null;
  const after = cash === null || change === null ? null : str(buy ? roundScaled(cash - change, 2, 'down') : cash + change);
  const projection = projectedAccount(view, units, change === null ? null : str(change), buy);
  const held = dec(view.units ?? null);
  const bought = dec(units);
  const heldAfter = held === null || bought === null ? null : held + (buy ? bought : -bought);
  const preview: TradePreview | null = units === null ? null : { side: buy ? 'buy' : 'sell', units, total: projection.total };
  useWhenSet(JSON.stringify(preview), () => view.onPreview?.(preview));
  const line = (label: string, now: string, then: string, testId?: string) => (
    <div className="tk-line" data-testid={testId}>
      <span>{label}</span>
      <bdi>{now}</bdi>
      <span aria-hidden="true">→</span>
      <bdi>{then}</bdi>
    </div>
  );
  return (
    <section className="tk-model trace-model" aria-label={t('Trade simulation')} data-testid="trade-simulation">
      <div className="tk-line tk-line--head" aria-hidden="true">
        <strong>{t('Spot trade')}</strong>
        <span>{t('Now')}</span>
        <span />
        <span>{t('After trade')}</span>
      </div>
      {line(t(buy ? 'Cash floor' : 'Cash estimate'), num.cents(cash === null ? null : str(cash)), num.cents(after))}
      {view.units !== undefined &&
        line(
          t('Units of', { asset: trade.base }),
          num.coin(view.units),
          heldAfter === null || heldAfter < 0n ? '—' : num.coin(str(heldAfter)),
        )}
      {line(t('Spot weight', { asset: trade.base }), num.share(projection.before), num.share(projection.after))}
      {line(t('Net exposure'), num.money(view.net), num.money(value.after))}
      {line(t(buy ? 'At max cost' : 'Marked value'), num.money(view.total), num.money(projection.total))}
      <div className="tk-stress trace-stress">
        <div className="tk-moves">
          <strong>{t('If asset moves', { asset: trade.base })}</strong>
          <div role="group" aria-label={t('Price moves to try')}>
            {MOVES.map((p) => (
              <Key key={p} variant="quiet" aria-pressed={p === move} onPress={() => choose(p)}>
                {moveWords(p)}
              </Key>
            ))}
          </div>
        </div>
        <div className="tk-line tk-line--impact" aria-live="polite" data-testid="trade-simulation-impact">
          <span>{t('Account change', { move: moveWords(move) })}</span>
          <bdi data-trend={tone(value.now)}>{num.moneyChange(value.now)}</bdi>
          <span aria-hidden="true">→</span>
          <bdi data-trend={tone(value.projected)}>{num.moneyChange(value.projected)}</bdi>
        </div>
        <small>
          {value.projected === null
            ? t(view.net === null || view.mark === null ? 'Exposure unavailable' : 'Quote needed')
            : shiftWords(shiftOf(value.now, value.projected), t)}
        </small>
      </div>
    </section>
  );
}
