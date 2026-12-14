import type { ReactNode } from 'react';
import { Button } from '@intafaced/ui/lit';
import { Skeleton } from '@intafaced/ui/lit/templates';
import { isVerifyFirst, isServiceNotConnected, type ApiResult } from '../../shared/api';
import { VerifyFirstNote } from '../../shared/verify-first';
import { canTryAgain, embeddedKey, RAW_CODE } from '../../shared/failure-words';
import { uiCopy, uiMessage } from '../../shared/ui-copy';
import { refusalCopy } from '../../data/refusals';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;

export function Failure({ result, retry }: { result: Refusal; retry?: () => void }) {
  const { Copy, languageFor, requestedLocale } = uiCopy.useCopy();
  if (isVerifyFirst(result)) return <VerifyFirstNote code={result.code} />;
  const again =
    retry && canTryAgain(result) ? (
      <Button tone="secondary" onClick={retry}>
        <Copy k="retry" />
      </Button>
    ) : null;
  if (isServiceNotConnected(result.code)) {
    return (
      <div data-testid="failure" className="lt-refusal" role="status">
        <h3 className="lt-refusal-title">
          <Copy k="not_mounted" />
        </h3>
        <p className="lt-refusal-body">
          <Copy k="serviceNotConnected" />
        </p>
      </div>
    );
  }
  const rawCode = RAW_CODE.test(result.message.trim()) ? result.message.trim() : result.code ? embeddedKey(result.message) : undefined;
  if (rawCode && !result.messageCopy) {
    const words = refusalCopy(result.code ?? rawCode);
    const uncertain = result.reason === 'uncertain';
    return (
      <div data-testid="failure" className="lt-refusal" role={uncertain ? 'alert' : 'status'}>
        <h3 className="lt-refusal-title">{uncertain ? <Copy k="uncertain" /> : words.title}</h3>
        <p className="lt-refusal-body">{uncertain ? <Copy k="gatewayUncertain" /> : words.body}</p>
        {!uncertain && words.action && (
          <a className="lt-link" href={words.action.href}>
            {words.action.label}
          </a>
        )}
        {words.reference && <small className="lt-ref">{words.reference}</small>}
        {again}
      </div>
    );
  }
  return (
    <div data-testid="failure" className="lt-refusal" role={result.reason === 'uncertain' ? 'alert' : 'status'}>
      <h3 className="lt-refusal-title">
        <Copy k={result.reason} />
      </h3>
      <p className="lt-refusal-body" lang={result.messageCopy ? languageFor(result.messageCopy.key) : undefined}>
        {result.messageCopy ? uiMessage(result.messageCopy, requestedLocale) : result.message}
      </p>
      {result.reason === 'unauthorized' ? (
        <a className="lt-link" href={`/login?redirect=${encodeURIComponent(location.pathname + location.search)}`}>
          <Copy k="signIn" />
        </a>
      ) : (
        again
      )}
    </div>
  );
}

export function Empty({ title, children, action }: { title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="lt-empty">
      <h3 className="lt-empty-title">{title}</h3>
      {children ? <p className="lt-empty-body">{children}</p> : null}
      {action}
    </div>
  );
}

export function Loading({ label }: { label?: ReactNode }) {
  const { Copy } = uiCopy.useCopy();
  return (
    <div role="status">
      <Skeleton shape="rows" count={2} />
      <span className="lt-hint">{label ?? <Copy k="loading" />}…</span>
    </div>
  );
}
