import { Key } from '@intafaced/ui/app';
import { marketName, num } from '../../../../data';
import { venueCopy } from '../../venue/venue-copy';
import { fillsAtOnce } from './limit-review';
import { venueConvertCopy } from '../convert/venue-convert-copy';
import { SheetLine, SheetLines, SheetNotice } from '../sheet-parts';
import { venueTradeCopy } from './copy';
import { inUnit, useStamp } from './figures';
import type { StepParts } from './steps';
import type { Trade } from './use-trade';

export function useLimitReviewStep({ conversion, limitReview }: Trade, onWallet: () => void): StepParts {
  const { t } = venueTradeCopy.useCopy();
  const vt = venueConvertCopy.useCopy().t;
  const v = venueCopy.useCopy().t;
  const time = useStamp();
  const review = limitReview.shown ?? limitReview.leaving;
  if (!review) return { body: null, foot: null };
  const { ask, preview, priceNow } = review;
  const buying = ask.side === 'buy';
  const coin = marketName(ask.pair.base);
  const quote = ask.pair.quote;
  const sending = limitReview.stage === 'sending';
  const checking = limitReview.stage === 'checking';
  const signer = sending ? null : conversion.orderSigner();
  const sessionIssue = signer && 'refusal' in signer ? signer.refusal.message : null;
  const problem = sessionIssue ?? limitReview.problem;
  const fee = (of: typeof preview.venueFee) => (of.known ? inUnit(of.value.amount, of.value.asset) : t('Not known'));
  const body = (
    <div className="app-stack" data-testid="cvt-limit-review">
      {limitReview.changed ? (
        <SheetNotice role="alert" testId="cvt-limit-changed">
          {v('Review changed')}
        </SheetNotice>
      ) : null}
      <div className="app-box">
        <SheetLines
          lines={[
            { label: t(buying ? 'You entered' : 'You sell'), value: inUnit(ask.amount, ask.from), line: 'spend' },
            buying ? { label: t('Most it can cost'), value: inUnit(review.cost, quote), line: 'max-cost' } : null,
            { label: t('You get about'), value: inUnit(review.gets, ask.to), line: 'get-about' },
            {
              label: t('Target rate'),
              value: vt('Best price value', { base: coin, price: num.exact(ask.price), quote }),
              line: 'target',
            },
            {
              label: t('Price now'),
              value: priceNow === null ? t('Not known') : vt('Best price value', { base: coin, price: num.exact(priceNow), quote }),
              line: 'price-now',
            },
            { label: t('Fee'), value: fee(preview.venueFee), line: 'venue-fee' },
            { label: t('Our fee'), value: buying ? t('None on a buy') : fee(preview.builderFee), line: 'builder-fee' },
            { label: t('From'), value: t('Trading account') },
            { label: t('Prices read'), value: time(review.readAt, true), line: 'read-at' },
          ]}
        />
      </div>
      {fillsAtOnce(review) ? (
        <SheetNotice role="note" testId="cvt-limit-crosses" title={t('Limit crosses title')}>
          {t(buying ? 'Limit crosses buy' : 'Limit crosses sell')}
        </SheetNotice>
      ) : (
        <SheetLine>{t('Limit rests')}</SheetLine>
      )}
      <SheetLine>{t('Check limit')}</SheetLine>
      {problem ? (
        <SheetNotice role="alert" testId="cvt-limit-problem">
          {problem}
        </SheetNotice>
      ) : null}
    </div>
  );
  const foot = (
    <div className="app-sheet__foot">
      {sessionIssue ? (
        <Key variant="lime" wide="money-last-step" onClick={onWallet}>
          {t('Open wallet and session')}
        </Key>
      ) : (
        <Key
          variant="lime"
          wide="money-last-step"
          disabled={!limitReview.armed || checking || sending}
          aria-busy={checking || sending || undefined}
          onKeyDown={(e) => {
            if (e.repeat) e.preventDefault();
          }}
          onClick={() => void limitReview.confirm()}
        >
          {sending ? t('Sending') : checking ? t('Getting a price') : vt('Place limit convert')}
        </Key>
      )}
    </div>
  );
  return { body, foot };
}
