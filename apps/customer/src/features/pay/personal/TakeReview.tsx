import { useReducer, type ReactNode } from 'react';
import { localeTime } from '@intafaced/i18n/display';
import { Button } from '@intafaced/ui/lit';
import { Dialog } from '@intafaced/ui/lit/templates';
import { useInterval } from '../../../shared/outside';
import { uiCopy } from '../../../shared/ui-copy';
import { p2pDepth } from './p2p-depth-copy';

const clock = (at: Date) => localeTime(at, { hour: '2-digit', minute: '2-digit', second: '2-digit' });

function QuoteCountdown({
  endsAt,
  renewing,
  onRenew,
  now = () => Date.now(),
  children,
}: {
  endsAt: string;
  renewing: boolean;
  onRenew: () => void;
  now?: () => number;
  children: (ended: boolean) => ReactNode;
}) {
  const { t } = p2pDepth.useCopy();
  const end = new Date(endsAt);
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useInterval(tick, 1000);
  const left = Math.max(0, end.getTime() - now());
  const ended = left <= 0;
  const seconds = Math.ceil(left / 1000);
  return (
    <>
      <div role="timer" aria-live="off" data-testid="take-quote-countdown" data-ended={ended}>
        {ended ? (
          <p role="status">
            {t('quoteEnded', { time: clock(end) })}{' '}
            <Button type="button" tone="secondary" disabled={renewing} onClick={onRenew} data-testid="take-quote-renew">
              {renewing ? t('quoteLocking') : t('quoteRenew')}
            </Button>
          </p>
        ) : (
          <p className="lt-hint">
            {t('quoteHeld', { left: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`, time: clock(end) })}
          </p>
        )}
      </div>
      {children(ended)}
    </>
  );
}

export function TakeReviewDialog({
  busy,
  onClose,
  endsAt,
  renewing,
  onRenew,
  onConfirm,
  intro,
  children,
}: {
  busy: boolean;
  onClose: () => void;
  endsAt: string;
  renewing: boolean;
  onRenew: () => void;
  onConfirm: (() => void) | null;
  intro: ReactNode;
  children: (ended: boolean) => ReactNode;
}) {
  const { t } = p2pDepth.useCopy();
  return (
    <Dialog
      closeLabel={uiCopy.t('closeDialog')}
      title={t('takeReviewTitle')}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <div className="lt-stack" data-testid="take-review-dialog">
        {intro}
        <QuoteCountdown endsAt={endsAt} renewing={renewing} onRenew={onRenew}>
          {(ended) => (
            <>
              {children(ended)}
              <div className="lt-actions">
                <Button tone="quiet" disabled={busy} onClick={onClose}>
                  {t('takeBack')}
                </Button>
                {onConfirm ? (
                  <Button tone="primary" disabled={busy || ended} onClick={onConfirm} data-testid="take-confirm">
                    {busy ? t('takePlacing') : t('takeConfirm')}
                  </Button>
                ) : null}
              </div>
            </>
          )}
        </QuoteCountdown>
      </div>
    </Dialog>
  );
}
