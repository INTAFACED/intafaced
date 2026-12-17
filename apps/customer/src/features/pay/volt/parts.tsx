import { useId, useRef, type ReactNode } from 'react';
import { useOverflows } from '../../../shared/use-overflows';
import { Button } from '@intafaced/ui/lit';
import { Dialog, Skeleton, StatusChip } from '@intafaced/ui/lit/templates';
import { uiCopy, uiMessage } from '../../../shared/ui-copy';
import { isVerifyFirst, type ApiResult } from '../../../shared/api';
import { VerifyFirstNote } from '../../../shared/verify-first';
import type { Resource } from '../../../shared/resource';
import { displayAmount } from '../../../shared/money';
import { payCopy, PayCopy, payAuthoredMessage } from '../copy';
import type { MoneyKind } from '../portal/access/money-step';
import { StepUpNote } from '../portal/access/step-up';
import { useReviewedAction } from '../reviewed-action';

export { PayTime, payTimeText } from '../pay-time';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;

export function PayFailure({ result, retry }: { result: Failed; retry?: () => void }) {
  const { requestedLocale } = payCopy.useCopy();
  const { t, languageFor, requestedLocale: uiLocale } = uiCopy.useCopy();
  const authored = payAuthoredMessage(result);
  const shown = authored === undefined ? result : { ...result, message: authored };
  if (isVerifyFirst(result)) return <VerifyFirstNote code={result.code} />;
  return (
    <div lang={authored === undefined ? 'und' : requestedLocale}>
      <div
        className="lt-refusal"
        data-refusal={shown.reason === 'uncertain' ? 'unreachable' : 'refused'}
        role={shown.reason === 'uncertain' ? 'alert' : 'status'}
      >
        <h3 className="lt-refusal-title">{t(shown.reason)}</h3>
        <p className="lt-refusal-body">
          <span lang={shown.messageCopy ? languageFor(shown.messageCopy.key) : undefined}>
            {shown.messageCopy ? uiMessage(shown.messageCopy, uiLocale) : shown.message}
          </span>
        </p>
        {shown.reason === 'unauthorized' ? (
          <a className="lt-link" href={`/login?redirect=${encodeURIComponent(location.pathname + location.search)}`}>
            {t('signIn')}
          </a>
        ) : retry && shown.reason !== 'uncertain' ? (
          <Button tone="secondary" onClick={retry}>
            {t('retry')}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function EmptyState({ title, children, action }: { title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <div data-slot="empty-state" className="lt-empty">
      <h3 className="lt-empty-title">{title}</h3>
      {children ? <p className="lt-empty-body">{children}</p> : null}
      {action ? <div className="lt-actions">{action}</div> : null}
    </div>
  );
}

function PayLoading({ rows = 3 }: { rows?: number }) {
  return (
    <div data-slot="state-block" data-kind="loading" role="status" aria-busy="true" aria-label={uiCopy.t('loading')}>
      <Skeleton shape="rows" count={rows} />
    </div>
  );
}

export function PayState<T>({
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
  if (resource.status === 'loading') return <PayLoading />;
  if (resource.status === 'failed') return <PayFailure result={resource.failure} retry={retry} />;
  if (Array.isArray(resource.data) && !resource.data.length && empty)
    return (
      <EmptyState title={empty}>
        <PayCopy k="refreshWhenActivityIsAvailableForThis" />
      </EmptyState>
    );
  return <>{children(resource.data)}</>;
}

export function PayNotice({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="lt-held" aria-label={title}>
      <h3>{title}</h3>
      <p>{children}</p>
      {action}
    </section>
  );
}

export function PaySection({
  title,
  titleLanguage,
  description,
  action,
  children,
}: {
  title: string;
  titleLanguage?: string;
  description?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section data-testid="pay-section">
      <h2 lang={titleLanguage}>{title}</h2>
      {description && <p className="lt-hint">{description}</p>}
      {action ? <div className="lt-actions">{action}</div> : null}
      {children}
    </section>
  );
}

export function PayDetails({ values }: { values: [string, ReactNode, string?][] }) {
  return (
    <dl className="lt-kv" data-testid="pay-details">
      {values.map(([label, value, labelLanguage]) => (
        <div key={label}>
          <dt lang={labelLanguage}>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function PayAmount({ value, unit, label }: { value: string; unit: string; label: string }) {
  const viewport = useRef<HTMLSpanElement>(null);
  const digits = useRef<HTMLSpanElement>(null);
  const overflows = useOverflows(viewport, digits, value);
  const hintId = useId();
  const { requestedLocale } = payCopy.useCopy();
  const displayed = displayAmount(value);
  return (
    <span>
      <span>
        <span
          ref={viewport}
          tabIndex={overflows ? 0 : undefined}
          role={overflows ? 'region' : undefined}
          aria-label={overflows ? `${label} · ${unit}` : undefined}
          aria-describedby={overflows ? hintId : undefined}
          lang={requestedLocale}
          onKeyDown={(event) => {
            if (!overflows || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            const region = event.currentTarget;
            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
              event.preventDefault();
              region.scrollLeft += event.key === 'ArrowLeft' ? -40 : 40;
            } else if (event.key === 'Home' || event.key === 'End') {
              event.preventDefault();
              region.scrollLeft = event.key === 'Home' ? 0 : region.scrollWidth;
            }
          }}
        >
          <span
            className="lt-mono"
            ref={digits}
            lang="zxx"
            data-exact-amount={value}
            onCopy={(event) => {
              const selection = window.getSelection();
              if (!selection || selection.rangeCount !== 1 || selection.toString() !== displayed) return;
              const range = selection.getRangeAt(0);
              if (!event.currentTarget.contains(range.startContainer) || !event.currentTarget.contains(range.endContainer)) return;
              event.clipboardData.setData('text/plain', value);
              event.preventDefault();
            }}
          >
            {displayed}
          </span>
        </span>{' '}
        <span lang="zxx">{unit}</span>
      </span>
      {overflows && (
        <span className="lt-hint" id={hintId} lang={requestedLocale}>
          <PayCopy k="scrollFullAmount" />
        </span>
      )}
    </span>
  );
}

const STATUS_LOOK = (value: string) =>
  ['failed', 'rejected', 'cancelled'].includes(value)
    ? 'failed'
    : ['captured', 'settled', 'active', 'approved'].includes(value)
      ? 'done'
      : ['pending', 'open'].includes(value)
        ? 'pending'
        : 'unknown';

export function Status({ value }: { value: string }) {
  return (
    <span lang="zxx">
      <StatusChip status={STATUS_LOOK(value)} label={value.replaceAll('_', ' ')} />
    </span>
  );
}

export function MutationResult({
  result,
  title,
  refreshed = false,
}: {
  result: ApiResult<unknown> | null;
  title: string;
  refreshed?: boolean;
}) {
  if (!result) return null;
  return result.ok ? (
    <p className="lt-hint" role="status">
      <PayCopy k={refreshed ? 'theServiceConfirmedTheAction' : 'theServiceConfirmedTheActionRefreshThe'} params={{ title }} />
    </p>
  ) : (
    <PayFailure result={result} />
  );
}

const TONE = { primary: 'primary', secondary: 'secondary', sell: 'primary' } as const;

export function ReviewedAction<T>({
  title,
  description,
  review,
  perform,
  onConfirmed,
  onOpen,
  disabled = false,
  disabledReason,
  variant = 'secondary',
  stepUp,
  ready = true,
  notReadyReason,
}: {
  title: string;
  description: string;
  review?: ReactNode;
  perform: (currentReview: () => boolean) => Promise<ApiResult<T>>;
  onConfirmed?: (data: T) => void;
  onOpen?: () => void;
  disabled?: boolean;
  disabledReason?: string;
  variant?: 'primary' | 'secondary' | 'sell';
  stepUp?: MoneyKind;
  ready?: boolean;
  notReadyReason?: string;
}) {
  const { opened, busy, result, unknown, open, close, confirm } = useReviewedAction({ perform, onConfirmed, disabled, stepUp, ready });
  return (
    <div className="lt-actions" title={disabled ? disabledReason : undefined}>
      <Button
        tone={TONE[variant]}
        disabled={disabled || busy || unknown}
        aria-hidden={opened || undefined}
        onClick={() => {
          onOpen?.();
          open();
        }}
      >
        {title}
      </Button>
      <MutationResult result={result} title={title} refreshed={Boolean(onConfirmed)} />
      {opened && (
        <Dialog closeLabel={uiCopy.t('closeDialog')} title={payCopy.t('review', { title: title })} onClose={close}>
          <div data-testid="form-stack" className="lt-stack">
            <p className="lt-hint">{description}</p>
            {review}
            {stepUp && <StepUpNote kind={stepUp} />}
            <MutationResult result={result} title={title} refreshed={Boolean(onConfirmed)} />
            {!ready && notReadyReason ? <p className="lt-hint">{notReadyReason}</p> : null}
            <Button tone={TONE[variant]} disabled={!ready || busy || unknown} onClick={() => void confirm()}>
              {busy ? payCopy.t('waitingForConfirmation') : title}
            </Button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

export { Field } from '@intafaced/ui/lit';
