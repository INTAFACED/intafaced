import type { ReactNode } from 'react';
import { Key, Note, Skel } from '@intafaced/ui/app';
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
      <Key variant="grey" onClick={retry}>
        <Copy k="retry" />
      </Key>
    ) : null;
  if (isServiceNotConnected(result.code)) {
    return (
      <div data-testid="failure" className="app-refusal" role="status">
        <h3 className="app-head">
          <Copy k="not_mounted" />
        </h3>
        <p>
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
      <div data-testid="failure" className="app-refusal" role={uncertain ? 'alert' : 'status'}>
        <h3 className="app-head">{uncertain ? <Copy k="uncertain" /> : words.title}</h3>
        <p>{uncertain ? <Copy k="gatewayUncertain" /> : words.body}</p>
        {!uncertain && words.action && (
          <a className="app-link" href={words.action.href}>
            {words.action.label}
          </a>
        )}
        {words.reference && <code className="app-mono">{words.reference}</code>}
        {again}
      </div>
    );
  }
  return (
    <div data-testid="failure" className="app-refusal" role={result.reason === 'uncertain' ? 'alert' : 'status'}>
      <h3 className="app-head">
        <Copy k={result.reason} />
      </h3>
      <p lang={result.messageCopy ? languageFor(result.messageCopy.key) : undefined}>
        {result.messageCopy ? uiMessage(result.messageCopy, requestedLocale) : result.message}
      </p>
      {result.reason === 'unauthorized' ? (
        <a className="app-link" href={`/login?redirect=${encodeURIComponent(location.pathname + location.search)}`}>
          <Copy k="signIn" />
        </a>
      ) : (
        again
      )}
    </div>
  );
}

export function Empty({ title, children, action }: { title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return <Note name={title} sub={children} keys={action} />;
}

export function Loading({ label }: { label?: ReactNode }) {
  const { Copy } = uiCopy.useCopy();
  return (
    <div role="status">
      <Skel rows={2} />
      <span className="app-sr">{label ?? <Copy k="loading" />}…</span>
    </div>
  );
}
