import type { KeyboardEvent, ReactNode } from 'react';
import { Button } from '@intafaced/ui/lit';
import { Sheet } from '@intafaced/ui/lit/templates';
import type { SendReview } from './use-send-review';
import { AsOfLine } from './VenueKit';
import { venueCopy } from './venue-copy';

const aHeldKeyPressesNothing = (e: KeyboardEvent) => {
  if (e.repeat) e.preventDefault();
};

export function SendReviewSheet<A, T>({
  review,
  testId,
  title,
  confirmLabel,
  asOf,
  children,
}: {
  review: SendReview<A, T>;
  testId: string;
  title: string;
  confirmLabel: string;
  asOf: string | null;
  children: ReactNode;
}) {
  const { t } = venueCopy.useCopy();
  const checking = review.stage === 'checking';
  return (
    <Sheet open title={title} onClose={review.close} closeButton={false}>
      <div className="lt-stack" data-testid={testId}>
        {review.changed ? (
          <p className="lt-callout lt-callout-bad" role="alert" data-testid="send-review-changed">
            {t('Review changed')}
          </p>
        ) : null}
        {children}
        <AsOfLine asOf={asOf} />
        {review.problem ? (
          <p className="lt-callout lt-callout-bad" role="alert" data-testid="send-review-problem">
            {review.problem}
          </p>
        ) : null}
        <p className="lt-quiet">{t('Review sends nothing')}</p>
        <div className="lt-actions">
          <Button tone="secondary" onKeyDown={aHeldKeyPressesNothing} onClick={review.close}>
            {t('Cancel')}
          </Button>
          <Button
            tone="primary"
            busy={checking}
            disabled={!review.armed}
            onKeyDown={aHeldKeyPressesNothing}
            onClick={() => void review.confirm()}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </Sheet>
  );
}
