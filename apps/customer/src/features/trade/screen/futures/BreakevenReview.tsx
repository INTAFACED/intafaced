import { displayAmount } from '../../../../shared/money';
import { SendReviewSheet } from '../desk/SendReviewSheet';
import type { SendReview } from '../../venue/use-send-review';
import { word } from '../../venue/VenueKit';
import { venueCopy } from '../../venue/venue-copy';
import { exitLinesCopy } from './exit-lines-copy';
import { lateStop } from './exit-figures';
import { LateStop } from './late-stop';
import type { BreakevenFacts } from './use-breakeven';
import { deskName } from '../../venue/desk-name';

export function BreakevenReview<A>({ review, shown }: { review: SendReview<A, BreakevenFacts>; shown: BreakevenFacts }) {
  const { t } = exitLinesCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const { answer, position, stopsNow, symbol, assets, thenCloses } = shown;
  const quote = assets?.quote ?? '';
  const price = (value: string) => `${displayAmount(value)}${quote ? ` ${quote}` : ''}`;
  const rows: Array<[line: string, label: string, value: string, data?: string]> = [
    [
      'position',
      t('Breakeven review position'),
      t('Breakeven review position value', {
        side: word(v, 'side', position.side),
        size: displayAmount(position.size),
        base: assets?.base ?? deskName(symbol),
      }),
      position.size,
    ],
    ['entry', t('Breakeven review entry'), price(answer.entryPrice), answer.entryPrice],
    [
      'stop-now',
      t('Breakeven review stop now'),
      stopsNow.length === 0 ? t('Breakeven review no stop') : stopsNow.map(price).join(', '),
      stopsNow.join(','),
    ],
    ['to', t('Breakeven review new stop'), price(answer.triggerPrice), answer.triggerPrice],
    ['order', t('Breakeven review order'), t('Breakeven review order value', { side: word(v, 'side', answer.side) }), answer.side],
    ['judged', t('Exit review judged'), word(t, 'judged', 'mark')],
    ['mark', t('Exit review mark'), price(position.markPrice), position.markPrice],
    [
      'fees',
      t('Breakeven review fees'),
      t('Breakeven review fees value', {
        opening: displayAmount(answer.openingFees),
        quote,
        bps: displayAmount(answer.closeFeeBps),
      }),
    ],
  ];
  if (thenCloses) {
    const base = assets?.base ?? deskName(symbol);
    const { intent, left } = thenCloses;
    const closes = { side: word(v, 'side', intent.side), amount: displayAmount(intent.amount), base, price: price(intent.price ?? '') };
    rows.push(['closes', t('Half review closes'), t('Half review closes value', closes), intent.amount]);
    rows.push(['left', t('Half review left'), `${displayAmount(left)} ${base}`, left]);
  }
  return (
    <SendReviewSheet
      review={review}
      testId="breakeven-review"
      title={
        thenCloses
          ? t('Half review title', { symbol: deskName(symbol), part: String(thenCloses.part) })
          : t('Breakeven review title', { symbol: deskName(symbol) })
      }
      confirmLabel={t(thenCloses ? 'Confirm half' : 'Confirm breakeven')}
      asOf={shown.readAt}
      warned={lateStop(position, answer.triggerPrice)}
    >
      <LateStop held={position} stop={answer.triggerPrice} />
      <dl className="lt-kv">
        {rows.map(([line, label, value, data]) => (
          <div key={line}>
            <dt>{label}</dt>
            <dd className="lt-num" data-line={line} data-value={data}>
              {value}
            </dd>
          </div>
        ))}
      </dl>
      {thenCloses ? <p className="lt-hint">{t('Half note')}</p> : null}
      {answer.replaces.length > 0 ? <p className="lt-hint">{t('Breakeven review replaces')}</p> : null}
    </SendReviewSheet>
  );
}
