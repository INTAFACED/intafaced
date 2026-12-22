import { useId, type ReactNode } from 'react';
import { Button } from '@intafaced/ui/lit';
import { Skeleton } from '@intafaced/ui/lit/templates';
import { isServiceNotConnected, isVerifyFirst, type ApiResult } from '../../../shared/api';
import { VerifyFirstNote } from '../../../shared/verify-first';
import { canTryAgain } from '../../../shared/try-again';
import { uiCopy, uiMessage } from '../../../shared/ui-copy';
import { refusalCopy } from '../../../data/refusals';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;
type UiT = ReturnType<typeof uiCopy.useCopy>['t'];

const RAW_CODE = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/i;
const EMBEDDED_KEY = /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)*\.[a-z][a-z0-9]*(?:_[a-z0-9]+)*\b/gi;
const embeddedKey = (message: string) => message.match(EMBEDDED_KEY)?.find((key) => key.includes('_'));

export interface FailureWords {
  title: string;
  body: string;
  bodyLang?: string;
  reference?: string;
  action?: { label: string; href: string };
  role: 'alert' | 'status';
  retry: boolean;
}

function failureWords(
  result: Failed,
  ui: { t: UiT; languageFor: (key: never) => string | undefined; requestedLocale: Parameters<typeof uiMessage>[1] },
): FailureWords {
  const { t } = ui;
  if (isServiceNotConnected(result.code)) return { title: t('not_mounted'), body: t('serviceNotConnected'), role: 'status', retry: false };
  if (isVerifyFirst(result))
    return {
      title: t('verifyFirstTitle'),
      body: t('verifyFirst'),
      action: { label: t('verifyNow'), href: '/verification' },
      role: 'status',
      retry: false,
    };
  const rawCode = RAW_CODE.test(result.message.trim()) ? result.message.trim() : result.code ? embeddedKey(result.message) : undefined;
  if (rawCode && !result.messageCopy) {
    const words = refusalCopy(result.code ?? rawCode);
    const uncertain = result.reason === 'uncertain';
    return {
      title: uncertain ? t('uncertain') : words.title,
      body: uncertain ? t('gatewayUncertain') : words.body,
      action: uncertain ? undefined : words.action,
      reference: words.reference,
      role: uncertain ? 'alert' : 'status',
      retry: canTryAgain(result),
    };
  }
  return {
    title: t(result.reason),
    body: result.messageCopy ? uiMessage(result.messageCopy, ui.requestedLocale) : result.message,
    bodyLang: result.messageCopy ? ui.languageFor(result.messageCopy.key as never) : undefined,
    action:
      result.reason === 'unauthorized'
        ? { label: t('signIn'), href: `/login?redirect=${encodeURIComponent(location.pathname + location.search)}` }
        : undefined,
    role: result.reason === 'uncertain' ? 'alert' : 'status',
    retry: result.reason !== 'unauthorized' && canTryAgain(result),
  };
}

export function Failure({ result, retry }: { result: Failed; retry?: () => void }) {
  const ui = uiCopy.useCopy();
  const words = failureWords(result, ui);
  if (isVerifyFirst(result)) return <VerifyFirstNote code={result.code} />;
  return (
    <div className="lt-refusal" data-testid="failure" data-refusal="refused" role={words.role}>
      <h3 className="lt-refusal-title">{words.title}</h3>
      <p className="lt-refusal-body" lang={words.bodyLang}>
        {words.body}
      </p>
      {words.action ? (
        <a className="lt-link" href={words.action.href}>
          {words.action.label}
        </a>
      ) : null}
      {words.reference ? <p className="lt-ref">{words.reference}</p> : null}
      {retry && words.retry ? (
        <Button tone="secondary" onClick={retry}>
          {ui.t('retry')}
        </Button>
      ) : null}
    </div>
  );
}

export function Loading({ label }: { label?: ReactNode }) {
  const { t } = uiCopy.useCopy();
  return (
    <div role="status">
      <Skeleton shape="rows" count={3} />
      <span className="lt-sr">
        {label ?? t('loading')}
        {'…'}
      </span>
    </div>
  );
}

export function Panel({
  title,
  lead,
  children,
  id,
  actions,
  level = 2,
}: {
  title: ReactNode;
  lead?: ReactNode;
  children: ReactNode;
  id?: string;
  actions?: ReactNode;
  level?: 2 | 3;
}) {
  const heading = useId();
  const Heading = level === 2 ? 'h2' : 'h3';
  return (
    <section aria-labelledby={heading} id={id}>
      <Heading id={heading}>{title}</Heading>
      {lead ? <p className="lt-hint">{lead}</p> : null}
      {actions ? <div className="lt-actions">{actions}</div> : null}
      {children}
    </section>
  );
}
