import type { ReactNode } from 'react';
import { Button } from '@intafaced/ui/lit';
import { Sheet } from '@intafaced/ui/lit/templates';
import { aHeldKeyPressesNothing, ConfirmKey } from '../../venue/ConfirmKey';
import type { SendReview } from '../../venue/use-send-review';
import { AsOfLine } from '../../venue/VenueKit';
import { SessionFirst, useSessionFirst } from '../../venue/VenueSession';
import { venueCopy } from '../../venue/venue-copy';

export function SendReviewSheet<A, T>({
  review,
  testId,
  title,
  confirmLabel,
  backLabel,
  asOf,
  note,
  signedBy = 'trading session',
  about,
  changedSays,
  children,
}: {
  review: SendReview<A, T>;
  testId: string;
  title: string;
  confirmLabel: string;
  backLabel?: string;
  asOf: string | null;
  note?: string;
  signedBy?: 'trading session' | 'wallet or engine';
  about?: 'order' | 'change';
  changedSays?: string;
  children: ReactNode;
}) {
  const { t } = venueCopy.useCopy();
  const checking = review.stage === 'checking';
  const sessionFirst = useSessionFirst() && signedBy === 'trading session';
  return (
    <Sheet
      open
      title={title}
      onClose={review.close}
      closeButton={false}
      testId={testId}
      footer={
        <>
          <Button tone="secondary" data-autofocus="" onKeyDown={aHeldKeyPressesNothing} onClick={review.close}>
            {backLabel ?? t('Cancel')}
          </Button>
          {sessionFirst ? null : (
            <ConfirmKey
              phase={review.phase}
              words={confirmLabel}
              about={about}
              busy={checking}
              disabled={!review.armed}
              onKeyDown={aHeldKeyPressesNothing}
              onClick={() => void review.confirm()}
            />
          )}
        </>
      }
    >
      <div className="lt-stack">
        {review.changed ? (
          <p className="lt-callout lt-callout-bad" role="alert" data-testid="send-review-changed">
            {changedSays ?? t('Review changed')}
          </p>
        ) : null}
        {review.problem ? (
          <p className="lt-callout lt-callout-bad" role="alert" data-testid="send-review-problem">
            {review.problem}
          </p>
        ) : null}
        {children}
        {signedBy === 'trading session' ? <SessionFirst /> : null}
        <div className="lt-stack-tight">
          <p className="lt-hint">{note ?? t('Review sends nothing')}</p>
          <AsOfLine asOf={asOf} />
        </div>
      </div>
    </Sheet>
  );
}
