import { useState } from 'react';
import { Key } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/ticket.css';
import {
  MOVES,
  moveWords,
  projectedAccount,
  scenario,
  shiftOf,
  tone,
  type Shift,
  type TicketView,
  type TradePreview,
} from '../../../../shared/trace';
import { useWhenSet } from '../../../../shared/outside';
import { num } from '../../../../data/figures';
import { dec, roundScaled, str } from '../../../../data/decimal';
import { UNKNOWN } from '../../../../data/format';
import { venueTradeCopy, type TradeCopy } from './copy';
import type { Trade } from './use-trade';
import { netOf, PAY, times, units as amountOf } from './math';
import { sizeOf } from './limit-review';
import { formatAmount } from '../../../../shared/money';
import { marketName } from '../../../../data/market-name';

function shiftWords(shift: Shift | null, t: TradeCopy): string | null {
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

type Fill = { units: string; change: string; paid: string | null };

function fillOf(trade: Trade): Fill | null {
  const { pair, spend } = trade;
  if (!trade.ready || pair === null || spend === null) return null;
  if (trade.resting) {
    const price = amountOf(trade.target);
    if (price === null || price <= 0n || trade.partner) return null;
    const ask = { from: trade.from, to: trade.to, side: trade.side, amount: formatAmount(spend), price: formatAmount(price), pair };
    const size = sizeOf(ask);
    return size > 0n ? { units: formatAmount(size), change: formatAmount(times(size, price)), paid: null } : null;
  }
  const q = trade.quote;
  const known = q?.fill.known && q.venueFee.known && (q.builderFee.kind === 'none' || q.builderFee.amount.known);
  if (!q || !known || !q.fill.known) return null;
  const buy = trade.side === 'buy';
  const units = buy ? netOf(q) : q.fill.amount;
  const change = buy ? q.maxCost : netOf(q);
  return units === null || change === null ? null : { units, change, paid: trade.partner ? formatAmount(spend) : null };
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
  const buy = trade.side === 'buy';
  const fill = fillOf(trade);
  const units = fill?.units ?? null;
  const value = scenario(view.net, view.mark, units, trade.side, move);
  const partner = trade.partner !== null;
  const cashAsset = partner ? trade.from : (trade.pair?.quote ?? PAY);
  const inCents = partner || cashAsset === PAY;
  const cash = dec(partner ? trade.free : trade.balances?.find((b) => b.asset === cashAsset)?.free);
  const change = fill ? dec(partner ? fill.paid : fill.change) : null;
  const left = cash === null || change === null ? null : buy ? cash - change : cash + change;
  const after = left === null || left < 0n ? null : str(inCents && buy ? roundScaled(left, 2, 'down') : left);
  const projection = projectedAccount(view, units, partner || cashAsset !== PAY ? null : (fill?.change ?? null), buy);
  const held = dec(view.units ?? null);
  const bought = dec(units);
  const heldAfter = held === null || bought === null ? null : held + (buy ? bought : -bought);
  const preview: TradePreview | null = units === null ? null : { side: trade.side, units, total: projection.total };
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
        <strong>{t(trade.tab === 'convert' ? 'Conversion' : 'Spot trade')}</strong>
        <span>{t('Now')}</span>
        <span />
        <span>{t('After trade')}</span>
      </div>
      {line(
        inCents && !partner ? t(buy ? 'Cash floor' : 'Cash estimate') : t('Units of', { asset: marketName(cashAsset) }),
        (inCents ? num.cents : num.coin)(cash === null ? null : str(cash)),
        (inCents ? num.cents : num.coin)(after),
      )}
      {view.units !== undefined &&
        line(
          t('Units of', { asset: trade.base }),
          num.coin(view.units),
          heldAfter === null || heldAfter < 0n ? UNKNOWN : num.coin(str(heldAfter)),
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
          <span>{t('Account change')}</span>
          <bdi data-trend={tone(value.now)}>{num.moneyChange(value.now)}</bdi>
          <span aria-hidden="true">→</span>
          <bdi data-trend={tone(value.projected)}>{num.moneyChange(value.projected)}</bdi>
        </div>
        <small>
          {value.projected === null
            ? t(view.net === null || view.mark === null ? 'Exposure unavailable' : trade.resting ? 'Target needed' : 'Quote needed')
            : shiftWords(shiftOf(value.now, value.projected), t)}
          {value.projected !== null && trade.resting ? ` ${t('At target note')}` : null}
        </small>
      </div>
    </section>
  );
}
