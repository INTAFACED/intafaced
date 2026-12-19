import { Key } from '@intafaced/ui/app';
import { num, type MarketRow } from '../../../../data';
import { usePreferences } from '../../../../shared/preferences';
import { stamp } from '../../../../shared/time';
import type { SendReview } from '../../venue/use-send-review';
import { SheetDialog, SheetLine, SheetLines, SheetNotice } from '../sheet-parts';
import { convertCopy } from './copy';
import { getsAtLeast, rateMet, type LimitAsk, type LimitReview } from './limit-convert-request';

export function LimitConvertReview({ review, market }: { review: SendReview<LimitAsk, LimitReview>; market: MarketRow }) {
  const { t } = convertCopy.useCopy();
  const { timeZone } = usePreferences();
  const shown = review.shown;
  if (!shown) return null;
  const { request, from, to } = shown.ask;
  const least = getsAtLeast(shown.ask);
  const rate = (price: string) => ({ base: market.base, price: num.priceIn(price, market.quote) });
  const checking = review.stage === 'checking';
  return (
    <SheetDialog
      alert
      testId="limit-review"
      title={t('Review limit convert')}
      description={t('Limit review hint')}
      back={{ label: t('Cancel'), onPress: review.close }}
      onClose={review.close}
      foot={
        <Key
          variant="lime"
          wide="money-last-step"
          disabled={!review.armed || checking}
          aria-busy={checking || undefined}
          onKeyDown={(event) => {
            if (event.repeat) event.preventDefault();
          }}
          onClick={() => void review.confirm()}
        >
          {t('Place limit convert')}
        </Key>
      }
    >
      {review.changed ? (
        <SheetNotice role="alert" testId="limit-review-changed">
          {t('Limit review changed')}
        </SheetNotice>
      ) : null}
      <div className="app-box">
        <SheetLines
          label={t('Price details')}
          lines={[
            { label: t('Set aside now'), value: `${num.exact(request.amount)} ${from}`, line: 'spend' },
            least === null ? null : { label: t('You get at least'), value: `${num.coin(least)} ${to}`, line: 'get-least', total: true },
            { label: t('Target rate'), value: t('1 {base} = {price}', rate(request.targetRate)), line: 'target' },
            { label: t('Price now'), value: t('1 {base} ≈ {price}', rate(shown.priceNow)), line: 'price-now' },
            { label: t('House spread'), value: t('Included in the rate'), line: 'spread' },
            { label: t('Fee'), value: t('None separate'), line: 'fee' },
            { label: t('Price read'), value: stamp(shown.readAt, timeZone, undefined, true), line: 'read-at' },
          ]}
        />
      </div>
      <SheetLine>{t(rateMet(shown) ? 'Limit met now' : 'Limit waits')}</SheetLine>
      {review.problem ? (
        <SheetNotice role="alert" testId="limit-review-problem">
          {review.problem}
        </SheetNotice>
      ) : null}
    </SheetDialog>
  );
}
