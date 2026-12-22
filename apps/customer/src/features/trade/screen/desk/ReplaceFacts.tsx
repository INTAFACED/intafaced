import { displayAmount } from '../../../../shared/money';
import type { VenuePreview } from '../../venue-api';
import { Changed } from '../../venue/ConfirmKey';
import { moneyWords } from './order-change-words';
import { spotVenueCopy } from './venue-copy';

export interface Replaced {
  readonly side: 'buy' | 'sell';
  readonly from: { readonly price: string; readonly amount: string };
  readonly to: { readonly price: string; readonly amount: string };
  readonly preview: VenuePreview;
}

export const sameButPriced = (was: Replaced, now: Replaced) => was.from.amount === now.from.amount && was.to.amount === now.to.amount;

export function ReplaceFacts({
  now,
  was,
  gap,
  unit,
  lockTestId,
}: {
  now: Replaced;
  was: Replaced | null;
  gap: string;
  unit: { readonly base: string; readonly quote: string };
  lockTestId: string;
}) {
  const { t } = spotVenueCopy.useCopy();
  const fee = (value: VenuePreview['venueFee']) => (value.known ? moneyWords(value.value) : t('Fee unknown'));
  const amount = (value: string) => `${displayAmount(value)} ${unit.base}`.trim();
  const step = (order: Replaced['from']) => ({
    side: t(now.side === 'buy' ? 'Step buy' : 'Step sell'),
    amount: amount(order.amount),
    price: displayAmount(order.price),
  });
  const costs = [
    ['venue-fee', t('Replace venue fee'), fee(now.preview.venueFee), was && fee(was.preview.venueFee)],
    ['builder-fee', t('Replace our fee'), fee(now.preview.builderFee), was && fee(was.preview.builderFee)],
  ] as const;
  return (
    <div className="sm-replace" data-testid="replace-facts">
      <table>
        <thead>
          <tr>
            <td />
            <th scope="col">{t('Replace from')}</th>
            <th scope="col">{t('Replace to')}</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">{unit.quote ? t('Replace price', { quote: unit.quote }) : t('Price')}</th>
            <td data-line="from-price">
              <Changed was={was && displayAmount(was.from.price)} now={displayAmount(now.from.price)} />
            </td>
            <td data-line="to-price">
              <Changed was={was && displayAmount(was.to.price)} now={displayAmount(now.to.price)} />
            </td>
          </tr>
          <tr>
            <th scope="row">{unit.base ? t('Replace amount', { base: unit.base }) : t('Amount')}</th>
            <td data-line="from-amount">
              <Changed was={was && displayAmount(was.from.amount)} now={displayAmount(now.from.amount)} />
            </td>
            <td data-line="to-amount">
              <Changed was={was && displayAmount(was.to.amount)} now={displayAmount(now.to.amount)} />
            </td>
          </tr>
        </tbody>
      </table>
      <ol>
        <li>{t('Step cancel', step(now.from))}</li>
        <li>{t('Step place', step(now.to))}</li>
      </ol>
      <p data-testid="replace-gap">{gap}</p>
      <dl className="lt-kv">
        {costs.map(([line, label, value, before]) => (
          <div key={line}>
            <dt>{label}</dt>
            <dd className="lt-num" data-line={line}>
              <Changed was={before} now={value} />
            </dd>
          </div>
        ))}
        <div>
          <dt>{t('Replace locks')}</dt>
          <dd className="lt-num" data-testid={lockTestId} data-lock={now.preview.lock.amount}>
            <Changed was={was && moneyWords(was.preview.lock)} now={moneyWords(now.preview.lock)} />
          </dd>
        </div>
      </dl>
    </div>
  );
}
