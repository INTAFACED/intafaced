import { useContext, type ReactNode } from 'react';
import { Button } from '@intafaced/ui/lit';
import { Sheet } from '@intafaced/ui/lit/templates';
import { aHeldKeyPressesNothing, TypedLine, useKeyboardStart } from '../../venue/keyboard-start';
import { confirmKey, type SendReview } from '../../venue/use-send-review';
import { AsOfLine, UnsentNote } from '../../venue/VenueKit';
import { SessionFirst, useSessionFirst } from '../../venue/VenueSession';
import { venueCopy } from '../../venue/venue-copy';
import { PracticeMark } from '../../../../shared/PracticeMark';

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
  warned = false,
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
  /** It says something to read first, so Enter on a typed line leads here and no further. */
  warned?: boolean;
  children: ReactNode;
}) {
  const { t } = venueCopy.useCopy();
  const sessionFirst = useSessionFirst() && signedBy === 'trading session';
  const onConfirm = startsOnConfirm && !sessionFirst;
  const typed = useContext(TypedLine);
  const confirms = confirmKey(review);
  const start = useKeyboardStart(
    typed,
    review.armed && !review.changed && (review.problem === null || review.sameAgain) && !warned && !sessionFirst,
    () => {
      if (sessionFirst) return 'session first';
      if (review.armed) return 'read first';
      confirms.onClick();
      return review.stage === 'idle' ? 'too early' : null;
    },
  );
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
          <Button
            tone="secondary"
            data-autofocus={onConfirm || typed ? undefined : ''}
            onKeyDown={aHeldKeyPressesNothing}
            onClick={review.close}
          >
            {backLabel ?? t('Cancel')}
          </Button>
          {sessionFirst ? null : (
            <Button
              tone="primary"
              {...confirms}
              disabled={confirms.disabled && !onConfirm}
              data-autofocus={onConfirm ? '' : undefined}
              onKeyDown={aHeldKeyPressesNothing}
              {...start.send}
            >
              {confirmLabel}
            </Button>
          )}
        </>
      }
    >
      <section className="lt-stack" {...start.review}>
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
        <UnsentNote why={start.unsent} confirm={confirmLabel} />
        {children}
        {signedBy === 'trading session' ? <SessionFirst box /> : null}
        <div className="lt-stack-tight">
          <p className="lt-hint">{note ?? t('Review sends nothing')}</p>
          <AsOfLine asOf={asOf} />
        </div>
      </section>
    </Sheet>
  );
}
