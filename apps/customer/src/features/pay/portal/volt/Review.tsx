import type { ReactNode } from 'react';
import type { ApiResult } from '../../../../shared/api';
import { uiCopy as sharedUi, uiMessage } from '../../../../shared/ui-copy';
import { Button } from '@intafaced/ui/lit';
import { Sheet } from '@intafaced/ui/lit/templates';
import { payAuthoredMessage, payCopy } from '../../copy';
import { usePortalReview } from '../ui/PortalReview';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;

function Outcome({ result, title, refreshed }: { result: ApiResult<unknown> | null; title: string; refreshed: boolean }) {
  const { t, languageFor, requestedLocale } = sharedUi.useCopy();
  payCopy.useCopy();
  if (!result) return null;
  if (result.ok)
    return (
      <p className="lt-hint" role="status">
        {payCopy.t(refreshed ? 'theServiceConfirmedTheAction' : 'theServiceConfirmedTheActionRefreshThe', { title })}
      </p>
    );
  const authored = payAuthoredMessage(result);
  const failed: Failed = authored === undefined ? result : { ...result, message: authored };
  return (
    <div lang={authored === undefined ? 'und' : requestedLocale} role={failed.reason === 'uncertain' ? 'alert' : 'status'}>
      <div data-slot="state-block" data-kind="refused" className="lt-refusal" data-refusal="refused">
        <h3 className="lt-refusal-title">{t(failed.reason)}</h3>
        <p className="lt-refusal-body">
          <span lang={failed.messageCopy ? languageFor(failed.messageCopy.key) : undefined}>
            {failed.messageCopy ? uiMessage(failed.messageCopy, requestedLocale) : failed.message}
          </span>
        </p>
        {failed.reason === 'unauthorized' ? (
          <a className="lt-link" href={`/login?redirect=${encodeURIComponent(location.pathname + location.search)}`}>
            {t('signIn')}
          </a>
        ) : null}
      </div>
    </div>
  );
}

export function Review<T>({
  title,
  description,
  review,
  perform,
  onConfirmed,
  disabled = false,
  disabledReason,
  variant = 'secondary',
  ready = true,
  notReadyReason,
}: {
  title: string;
  description: string;
  review?: ReactNode;
  perform: (currentReview: () => boolean) => Promise<ApiResult<T>>;
  onConfirmed?: (data: T) => void;
  disabled?: boolean;
  disabledReason?: string;
  variant?: 'primary' | 'secondary' | 'sell';
  ready?: boolean;
  notReadyReason?: string;
}) {
  const { t: ui, languageFor: uiLanguage } = sharedUi.useCopy();
  const { opened, busy, result, unknown, open, close, confirm } = usePortalReview<T>({ perform, onConfirmed, disabled, ready });
  const tone = variant === 'secondary' ? 'secondary' : 'primary';
  const refreshed = Boolean(onConfirmed);
  return (
    <div title={disabled ? disabledReason : undefined}>
      <Button tone={tone} disabled={disabled || busy || unknown} onClick={open}>
        {title}
      </Button>
      <Outcome result={result} title={title} refreshed={refreshed} />
      {opened && (
        <Sheet
          open
          title={payCopy.t('review', { title })}
          closeLabel={ui('closeDialog')}
          closeLang={uiLanguage('closeDialog')}
          onClose={close}
        >
          <div data-testid="form-stack">
            <p className="lt-hint">{description}</p>
            {review}
            <Outcome result={result} title={title} refreshed={refreshed} />
            {!ready && notReadyReason ? <p className="lt-hint">{notReadyReason}</p> : null}
            <Button tone={tone} disabled={!ready || busy || unknown} onClick={() => void confirm()}>
              {busy ? payCopy.t('waitingForConfirmation') : title}
            </Button>
          </div>
        </Sheet>
      )}
    </div>
  );
}
