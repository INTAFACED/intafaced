import type { KeyboardEvent, ReactNode } from 'react';
import { Button } from '@intafaced/ui/lit';
import { Sheet } from '@intafaced/ui/lit/templates';
import type { SendReview } from '../../venue/use-send-review';
import { AsOfLine } from '../../venue/VenueKit';
import { SessionFirst, useSessionFirst } from '../../venue/VenueSession';
import { venueCopy } from '../../venue/venue-copy';
import { PracticeMark } from '../../../../shared/PracticeMark';

const aHeldKeyPressesNothing = (e: KeyboardEvent) => {
  if (e.repeat) e.preventDefault();
};

export function SendReviewSheet<A, T>({
  review,
  testId,
  title,
  confirmLabel,
  backLabel,
  asOf,
  note,
  signedBy = 'trading session',
  startsOnConfirm = false,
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
  /** Opened from the keyboard to make a position safer, so the next fresh Enter confirms. It waits as long as a click does. */
  startsOnConfirm?: boolean;
  children: ReactNode;
}) {
  const { t } = venueCopy.useCopy();
  const checking = review.stage === 'checking';
  const sessionFirst = useSessionFirst() && signedBy === 'trading session';
  const onConfirm = startsOnConfirm && !sessionFirst;
  return (
    <Sheet
      open
      title={title}
      mark={<PracticeMark />}
      onClose={review.close}
      closeButton={false}
      testId={testId}
      footer={
        <>
          <Button tone="secondary" data-autofocus={onConfirm ? undefined : ''} onKeyDown={aHeldKeyPressesNothing} onClick={review.close}>
            {backLabel ?? t('Cancel')}
          </Button>
          {sessionFirst ? null : (
            <Button
              tone="primary"
              busy={checking}
              disabled={!review.armed && !onConfirm}
              aria-disabled={!review.armed || undefined}
              data-autofocus={onConfirm ? '' : undefined}
              onKeyDown={aHeldKeyPressesNothing}
              onClick={() => void review.confirm()}
            >
              {confirmLabel}
            </Button>
          )}
        </>
      }
    >
      <div className="lt-stack">
        {review.changed ? (
          <p className="lt-callout lt-callout-bad" role="alert" data-testid="send-review-changed">
            {t('Review changed')}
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
