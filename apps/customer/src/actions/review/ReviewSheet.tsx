import { useId, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import type { VenueReviewReady } from '@intafaced/contracts/trade-venue-review-procedures';
import { Button, HIDDEN_MASK } from '@intafaced/ui/lit';
import { Sheet } from '@intafaced/ui/lit/templates';
import { displayAmount } from '../../shared/money';
import { useEventListener } from '../../shared/outside';
import { isMac } from '../../shared/platform';
import { usePreferences } from '../../shared/preferences';
import { useReveal } from '../../shared/reveal';
import { stamp } from '../../shared/time';
import { leavesTheDraft, type Review, type Steps } from './host';
import { reviewCopy } from './review-copy';

type Held = VenueReviewReady['position']['before'];
type Assets = { readonly base: string; readonly quote: string };

const withCommand = (e: { key: string; metaKey: boolean; ctrlKey: boolean }) => e.key === 'Enter' && (e.metaKey || e.ctrlKey);
const bareEnterSendsNothing = (e: ReactKeyboardEvent) => {
  if (e.key === 'Enter') e.preventDefault();
};

function useReviewWords(assets: Assets) {
  const { t } = reviewCopy.useCopy();
  const { hideBalances, timeZone } = usePreferences();
  const held = (position: Held) =>
    position === null
      ? t('Position none')
      : t(`Position ${position.side}`, { size: hideBalances ? HIDDEN_MASK : displayAmount(position.size), asset: assets.base });
  return { t, held, at: (iso: string) => stamp(iso, timeZone, undefined, true) };
}

function Pending({ ready, assets }: { ready: VenueReviewReady; assets: Assets }) {
  const { t, at } = useReviewWords(assets);
  const { pending } = ready;
  if (!pending) return null;
  const time = at(pending.startedAt);
  return (
    <p role="status" className="lt-callout" data-testid="review-pending" data-blocks={pending.blocks}>
      {pending.side && pending.size
        ? t('Pending known', { side: t(`side_${pending.side}`), size: displayAmount(pending.size), asset: assets.base, time })
        : t('Pending other', { time })}{' '}
      {pending.resolvesBy ? t('Pending by', { time: at(pending.resolvesBy) }) : null}{' '}
      {t(pending.blocks ? 'Pending blocks' : 'Pending shrinks')}
    </p>
  );
}

function Unknown({ review, assets }: { review: Review; assets: Assets }) {
  const { t, at, held } = useReviewWords(assets);
  const { ready = null, refusal = null } = review.shown ?? {};
  const resolvesBy = ready?.pending?.resolvesBy;
  const text =
    refusal?.code === 'trade.venue_target_gone'
      ? t('Position closed')
      : ready && !ready.pending
        ? t('Result settled', { position: held(ready.position.before) })
        : resolvesBy
          ? t('Result unknown by', { time: at(resolvesBy) })
          : t('Result unknown');
  return (
    <p role="status" className="lt-callout" data-testid="review-unknown">
      {text}
    </p>
  );
}

function Plan({ ready, assets }: { ready: VenueReviewReady; assets: Assets }) {
  const { t, at, held } = useReviewWords(assets);
  const { price, position, guard } = ready;
  const time = at(price.asOf);
  return (
    <>
      <div>
        <dt>{t('Position')}</dt>
        <dd className="lt-num" data-line="position">
          {t('Position moves', { before: held(position.before), after: held(position.after) })}
        </dd>
      </div>
      <div>
        <dt>{t('Highest fee')}</dt>
        <dd className="lt-num" data-line="highest-fee" data-value={guard.maxFee}>
          {t('Highest fee value', { fee: displayAmount(guard.maxFee), asset: assets.quote })}
        </dd>
      </div>
      <div>
        <dt>{t('Price now')}</dt>
        <dd className="lt-num" data-line="price-now" data-value={price.best ?? undefined}>
          {price.best ? t('Price now value', { price: displayAmount(price.best), asset: assets.quote, time }) : t('Price unread', { time })}
        </dd>
      </div>
    </>
  );
}

export interface ReviewParts {
  readonly title: string;
  readonly testId: string;
  readonly confirmLabel: string;
  readonly assets: Assets;
  readonly steps?: Steps & { readonly parts: ReactNode; readonly held: () => boolean };
  readonly lines: (ready: VenueReviewReady | null) => ReactNode;
  readonly details?: (ready: VenueReviewReady) => ReactNode;
  readonly answer?: ReactNode;
  readonly after?: ReactNode;
}

const NO_STEPS = { waits: false, acceptedRiskTier: null, parts: null, held: () => false };

export function ReviewSheet({
  review,
  title,
  testId,
  confirmLabel,
  assets,
  steps = NO_STEPS,
  lines,
  details,
  answer: answerLine,
  after,
}: ReviewParts & { review: Review }) {
  const { t } = reviewCopy.useCopy();
  const { shown, armed, outdated, confirm, close, again } = review;
  const [ringEnded, setRingEnded] = useState(false);
  const [heldPresses, setHeldPresses] = useState(0);
  const keys = useId();
  const news = useReveal<HTMLDivElement>([shown?.changed?.nth, shown?.refusal?.code, shown?.answer?.kind, outdated, heldPresses].join(), {
    block: 'start',
  });
  const press = (e: Event) => {
    if (!armed) return;
    if (steps.held()) setHeldPresses((n) => n + 1);
    else void confirm(e, steps);
  };
  useEventListener<KeyboardEvent>(document, 'keydown', (e) => {
    if (!shown || !withCommand(e)) return;
    e.preventDefault();
    press(e);
  });
  if (!shown) return null;
  const { ready, refusal, changed, sending, answer } = shown;
  const unknown = answer?.kind === 'unknown';
  const asks = ready !== null && !outdated && leavesTheDraft(answer);
  return (
    <Sheet
      open
      title={title}
      onClose={close}
      closeButton={false}
      testId={testId}
      footer={
        <>
          {asks ? (
            <p id={keys} className="lt-hint" data-testid="review-keys">
              {t(isMac ? 'Keys mac' : 'Keys other')}
            </p>
          ) : null}
          <Button tone="secondary" data-autofocus="" onClick={close}>
            {t('Back')}
          </Button>
          <Button
            tone="primary"
            busy={sending}
            disabled={!armed || steps.waits}
            aria-keyshortcuts="Meta+Enter Control+Enter"
            aria-describedby={asks ? keys : undefined}
            onKeyDown={bareEnterSendsNothing}
            onClick={(e) => press(e.nativeEvent)}
            data-lit-ring={ready && !ringEnded && (sending || answer) ? ready.order.side : undefined}
            onAnimationEnd={(e) => e.animationName === 'lit-ring-clear' && setRingEnded(true)}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div ref={news} className="lt-stack" data-sent={answer?.kind}>
        {changed ? (
          <p className="lt-callout lt-callout-bad" role="alert" data-testid="review-changed">
            {changed.why === null ? t('Changed') : t('Changed why', { detail: changed.why })}
          </p>
        ) : null}
        {refusal && !unknown ? (
          <div className="lt-callout lt-callout-bad lt-stack-tight" role="alert" data-testid="review-refused" data-code={refusal.code}>
            <p>{t('Not read', { detail: refusal.message })}</p>
            <Button tone="secondary" size="sm" onClick={again}>
              {t('Read again')}
            </Button>
          </div>
        ) : null}
        {outdated || (!ready && !refusal) ? (
          <p className="lt-quiet" role="status" data-testid="review-reading">
            {t('Reading')}
          </p>
        ) : null}
        {unknown ? <Unknown review={review} assets={assets} /> : ready ? <Pending ready={ready} assets={assets} /> : null}
        {answerLine}
        {steps.parts}
        {answer?.kind === 'outcome' && answer.outcome.accepted ? (
          <p className="lt-quiet" data-testid="review-as-confirmed">
            {t('As confirmed')}
          </p>
        ) : null}
        <dl className="lt-kv">
          {lines(ready)}
          {ready ? <Plan ready={ready} assets={assets} /> : null}
          {ready ? details?.(ready) : null}
        </dl>
        {after}
      </div>
    </Sheet>
  );
}
