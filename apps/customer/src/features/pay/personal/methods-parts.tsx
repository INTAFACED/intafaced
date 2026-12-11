import { useRef, useState, type ReactNode } from 'react';
import { Button, EmptyState } from '@intafaced/ui/lit';
import { RefusalBox, Sheet, Skeleton } from '@intafaced/ui/lit/templates';
import { isVerifyFirst, type ApiResult } from '../../../shared/api';
import { VerifyFirstNote } from '../../../shared/verify-first';
import type { Resource } from '../../../shared/resource';
import { uiCopy, uiMessage } from '../../../shared/ui-copy';
import { payAuthoredMessage, payCopy } from '../copy';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;

export function MethodsFailure({ result, retry }: { result: Failed; retry?: () => void }) {
  const { t, languageFor, requestedLocale } = uiCopy.useCopy();
  const pay = payCopy.useCopy();
  const authored = payAuthoredMessage(result);
  const body = authored ?? (result.messageCopy ? uiMessage(result.messageCopy, requestedLocale) : result.message);
  const lang = authored !== undefined ? pay.requestedLocale : result.messageCopy ? languageFor(result.messageCopy.key) : 'und';
  const signIn = result.reason === 'unauthorized';
  if (isVerifyFirst(result)) return <VerifyFirstNote code={result.code} />;
  return (
    <div role={result.reason === 'uncertain' ? 'alert' : 'status'} lang={lang}>
      <RefusalBox
        refusal={{
          variant: result.reason === 'uncertain' ? 'unreachable' : 'refused',
          title: t(result.reason),
          body,
          action: signIn
            ? { label: t('signIn'), href: `/login?redirect=${encodeURIComponent(location.pathname + location.search)}` }
            : undefined,
        }}
      />
      {!signIn && retry && result.reason !== 'uncertain' ? (
        <div className="lt-actions">
          <Button tone="secondary" onClick={retry}>
            {t('retry')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export function MethodsLoad<T>({
  resource,
  retry,
  empty,
  children,
}: {
  resource: Resource<T>;
  retry: () => void;
  empty?: string;
  children: (data: T) => ReactNode;
}) {
  if (resource.status === 'loading')
    return (
      <div role="status" aria-label={uiCopy.t('loading')}>
        <Skeleton shape="rows" />
      </div>
    );
  if (resource.status === 'failed') return <MethodsFailure result={resource.failure} retry={retry} />;
  if (Array.isArray(resource.data) && !resource.data.length && empty)
    return <EmptyState title={empty} body={payCopy.t('refreshWhenActivityIsAvailableForThis')} />;
  return <>{children(resource.data)}</>;
}

export function MethodsSection({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className="lt-stack" data-testid="pay-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{title}</h2>
      {description ? <p className="lt-hint">{description}</p> : null}
      {children}
    </section>
  );
}

export function MethodsNotice({ title, children }: { title: string; children: string }) {
  return (
    <section aria-label={title}>
      <RefusalBox refusal={{ variant: 'refused', title, body: children }} />
    </section>
  );
}

export function MethodsPages({
  count,
  limit,
  max = 200,
  setLimit,
}: {
  count: number;
  limit: number;
  max?: number;
  setLimit: (limit: number) => void;
}) {
  const full = count === limit;
  if (!full) return null;
  return (
    <div className="lt-toolbar">
      <p className="lt-hint">
        {payCopy.t('recordsWindow', { count: String(count), limit: String(limit) })}
        {payCopy.t('moreRecordsMayExist')}
      </p>
      {limit < max ? (
        <Button tone="secondary" onClick={() => setLimit(max)}>
          {payCopy.t('showRecords', { max: String(max) })}
        </Button>
      ) : null}
      {limit === max ? <p className="lt-hint">{payCopy.t('thisServiceHasNoContinuationCursorThis')}</p> : null}
    </div>
  );
}

export function MethodStatus({ value }: { value: string }) {
  const status = ['failed', 'rejected', 'cancelled', 'disabled'].includes(value)
    ? 'failed'
    : ['captured', 'settled', 'active', 'approved', 'enabled'].includes(value)
      ? 'done'
      : ['pending', 'open'].includes(value)
        ? 'pending'
        : undefined;
  return (
    <span className="lt-chip" data-status={status} lang="zxx">
      <span className="lt-chip-mark" aria-hidden="true" />
      {value.replaceAll('_', ' ')}
    </span>
  );
}

function ChangeResult({ result, title }: { result: ApiResult<unknown> | null; title: string }) {
  if (!result) return null;
  return result.ok ? (
    <p className="lt-hint" role="status">
      {payCopy.t('theServiceConfirmedTheAction', { title })}
    </p>
  ) : (
    <MethodsFailure result={result} />
  );
}

export function ReviewedChange<T>({
  title,
  description,
  review,
  perform,
  onConfirmed,
  ready = true,
  notReadyReason,
}: {
  title: string;
  description: string;
  review: ReactNode;
  perform: (current: () => boolean) => Promise<ApiResult<T>>;
  onConfirmed?: (data: T) => void;
  ready?: boolean;
  notReadyReason?: string;
}) {
  const [opened, setOpened] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ApiResult<T> | null>(null);
  const inFlight = useRef(false);
  const reviewId = useRef(0);
  const uncertain = Boolean(result && !result.ok && result.reason === 'uncertain');
  const close = () => {
    if (inFlight.current) return;
    reviewId.current += 1;
    setOpened(false);
  };
  async function confirm() {
    if (inFlight.current || !opened || !ready) return;
    const asked = reviewId.current;
    const current = () => reviewId.current === asked;
    inFlight.current = true;
    setBusy(true);
    try {
      const outcome = await perform(current);
      if (!current()) return;
      setResult(outcome);
      if (outcome.ok || outcome.reason === 'uncertain') {
        reviewId.current += 1;
        setOpened(false);
        if (outcome.ok) onConfirmed?.(outcome.data);
      }
    } finally {
      setBusy(false);
      inFlight.current = false;
    }
  }
  return (
    <div>
      <Button
        tone="secondary"
        disabled={busy || uncertain}
        onClick={() => {
          if (inFlight.current) return;
          reviewId.current += 1;
          setResult(null);
          setOpened(true);
        }}
      >
        {title}
      </Button>
      <ChangeResult result={result} title={title} />
      {opened ? (
        <Sheet open title={payCopy.t('review', { title })} onClose={close}>
          <div data-testid="form-stack">
            <p className="lt-hint">{description}</p>
            {review}
            <ChangeResult result={result} title={title} />
            {!ready && notReadyReason ? <p className="lt-hint">{notReadyReason}</p> : null}
            <div className="lt-actions">
              <Button tone="primary" disabled={!ready || busy || uncertain} onClick={() => void confirm()}>
                {busy ? payCopy.t('waitingForConfirmation') : title}
              </Button>
            </div>
          </div>
        </Sheet>
      ) : null}
    </div>
  );
}
