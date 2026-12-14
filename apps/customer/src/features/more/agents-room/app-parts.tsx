import { useId, useRef, type ReactNode } from 'react';
import { Fail, IconKey, Key, Note, Skel, Tag } from '@intafaced/ui/app';
import { isVerifyFirst, type ApiResult } from '../../../shared/api';
import { useFailureWords } from '../../../shared/failure-words';
import type { Resource } from '../../../shared/resource';
import { isTestBuild } from '../../../shared/test-build';
import { useModalDialog } from '../../../shared/modal-dialog';
import { uiCopy } from '../../../shared/ui-copy';
import { VerifyFirstNote } from '../../../shared/verify-first';
import '@intafaced/ui/app/parts-wayin.css';

export type Failed = Extract<ApiResult<unknown>, { ok: false }>;

export function AppFailure({ result, retry }: { result: Failed; retry?: () => void }) {
  const words = useFailureWords(result, Boolean(retry));
  if (isVerifyFirst(result)) return <VerifyFirstNote code={result.code} />;
  return (
    <div data-testid="failure">
      <Fail
        name={words.title}
        sub={
          <>
            <span lang={words.bodyLang}>{words.body}</span>
            {words.reference ? <> {words.reference}</> : null}
          </>
        }
        action={
          words.action ? (
            <Key variant="grey" href={words.action.href}>
              {words.action.label}
            </Key>
          ) : words.retry && retry ? (
            <Key variant="grey" onClick={retry}>
              {words.retry}
            </Key>
          ) : undefined
        }
      />
    </div>
  );
}

export function AppRead<T>({
  resource,
  retry,
  empty,
  rows = 3,
  children,
}: {
  resource: Resource<T>;
  retry: () => void;
  empty?: string;
  rows?: number;
  children: (data: T) => ReactNode;
}) {
  const { t } = uiCopy.useCopy();
  if (resource.status === 'loading') return <Skel rows={rows} label={t('loading')} />;
  if (resource.status === 'failed') return <AppFailure result={resource.failure} retry={retry} />;
  if (empty && (resource.data === null || (Array.isArray(resource.data) && resource.data.length === 0))) return <Note name={empty} />;
  return <>{children(resource.data)}</>;
}

export function WordTable({
  label,
  headers,
  stack = false,
  pair = false,
  fold = false,
  children,
}: {
  label: string;
  headers: readonly ReactNode[];
  stack?: boolean;
  pair?: boolean;
  fold?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={`app-wordtable${stack ? ' app-wordtable--stack' : ''}${pair ? ' app-wordtable--pair' : ''}${fold ? ' app-wordtable--fold' : ''}`}
      role="region"
      aria-label={label}
      tabIndex={0}
    >
      <table className="app-table">
        <thead>
          <tr>
            {headers.map((head, index) => (
              <th key={index} scope="col">
                {head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function PressKey({
  off,
  onPress,
  describedBy,
  pressed,
  expanded,
  lime = false,
  children,
}: {
  off?: boolean;
  onPress?: () => void;
  describedBy?: string;
  pressed?: boolean;
  expanded?: boolean;
  lime?: boolean;
  children: ReactNode;
}) {
  return (
    <Key
      variant={lime ? 'lime' : 'grey'}
      aria-expanded={expanded}
      aria-disabled={off || undefined}
      aria-describedby={describedBy}
      aria-pressed={pressed}
      onClick={off ? undefined : onPress}
    >
      {children}
    </Key>
  );
}

export function AgentSheet({
  title,
  onClose,
  foot,
  wideFoot = false,
  children,
}: {
  title: string;
  onClose: () => void;
  foot?: ReactNode;
  wideFoot?: boolean;
  children: ReactNode;
}) {
  const { t } = uiCopy.useCopy();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useModalDialog(ref);
  return (
    <dialog
      ref={ref}
      className="app-sheet app-agentsheet"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="app-sheet__grab" aria-hidden="true" />
      <div className="app-sheet__head">
        <h2 className="app-head" id={titleId}>
          {title}
        </h2>
        {isTestBuild() ? <Tag test>TEST</Tag> : null}
        <IconKey icon="close" label={t('closeDialog')} onPress={onClose} />
      </div>
      <div className="app-sheet__body">{children}</div>
      {foot ? <div className={wideFoot ? 'app-sheet__foot' : 'app-sheet__foot app-sheet__foot--end'}>{foot}</div> : null}
    </dialog>
  );
}
